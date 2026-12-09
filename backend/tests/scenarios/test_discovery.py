"""Merge suggestions and route watches end to end: triggers, JobRunner, notifier, mock push, /watches over ASGI."""

import httpx
import pytest

from app import ratelimit
from app.api import search
from app.auth import User, current_user
from app.main import app
from tests.scenarios.conftest import DAY, MAS, VIT, ist

pytestmark = pytest.mark.db


async def test_new_trip_suggests_merge_then_both_accept(env, group):
    h2 = await env.user()
    t2 = await env.from_hub_trip(h2, ist(18), ist(19))  # host-only trip close to the group's 18:25 pickup
    await env.runner.drain()
    sugg = await env.alerts("merge_suggested")
    assert set(sugg) == {group["host"], h2}
    assert len(env.pushed("merge_suggested")) == 2
    pid = await env.pool.fetchval("select id from public.merge_proposals where drop_trip_id = $1", t2)
    assert pid, "the bigger group trip survives"
    assert await env.rpc(h2, "select public.respond_merge($1, true)", pid) == "pending"
    assert await env.rpc(group["host"], "select public.respond_merge($1, true)", pid) == "merged"
    await env.runner.drain()
    assert set(await env.alerts("merged")) == {group["host"], group["a"], group["b"], h2}
    assert await env.pool.fetchval("select status from public.trips where id = $1", t2) == "merged"
    row = await env.pool.fetchrow(
        "select status, role from public.trip_members where trip_id = $1 and user_id = $2", group["trip"], h2
    )
    assert (row["status"], row["role"]) == ("approved", "member")
    # The agent re-planned the kept trip for the new rider and kept the pickup inside everyone's window.
    assert await env.pool.fetchval("select leave_at from public.trips where id = $1", group["trip"]) == ist(18, 25)


@pytest.fixture
async def api(env, monkeypatch):
    monkeypatch.setattr(search, "get_pool", lambda: env.pool)
    ratelimit._calls.clear()
    me = await env.user()
    app.dependency_overrides[current_user] = lambda: User(str(me), None)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as c:
        c.me = me
        yield c
    app.dependency_overrides.clear()


def watch_body(**over):
    body = {"origin": {"lat": MAS[0], "lng": MAS[1]}, "destination": {"lat": VIT[0], "lng": VIT[1]},
            "date": DAY.isoformat(), "time": ist(18, 30).isoformat(), "flex_minutes": 60}  # fmt: skip
    body.update(over)
    return body


async def test_watch_alerts_on_matching_trips_until_joined(env, api):
    r = await api.post("/watches", json=watch_body())
    assert r.status_code == 200, r.text
    h1, h2, h3 = await env.user(), await env.user(), await env.user()
    t1 = await env.from_hub_trip(h1, ist(18), ist(19))
    await env.from_hub_trip(h2, ist(22), ist(23))  # outside 18:30 ± 60 min
    await env.runner.drain()
    assert len((await env.alerts("route_match")).get(api.me, [])) == 1
    assert len([m for m in env.pushed("route_match") if m["to"].endswith(f"{api.me.hex[:12]}]")]) == 1
    await env.rpc(api.me, "select public.request_join($1, 1, 0)", t1)
    await env.from_hub_trip(h3, ist(18), ist(19))  # matches, but the watcher already has a seat
    await env.runner.drain()
    assert len((await env.alerts("route_match")).get(api.me, [])) == 1


async def test_watch_endpoint_validation(api):
    past = await api.post("/watches", json=watch_body(date="2020-01-01"))
    assert past.status_code == 422
    codes = [(await api.post("/watches", json=watch_body())).status_code for _ in range(11)]
    assert codes[:10] == [200] * 10 and codes[10] == 409
