"""Merge suggestions and route watches end to end: triggers, JobRunner, notifier, mock push, /watches over ASGI."""

import httpx
import pytest

from app import ratelimit
from app.api import search
from app.auth import User, current_user
from app.clients.routes_api import RouteResult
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


async def test_hidden_host_is_not_named_in_search_or_merge_alerts(env, api):
    h1, h2 = await env.user(), await env.user()
    await env.pool.execute("update public.profiles set hide_profile = true, avatar_url = 'http://pic' where id = $1", h1)
    t1 = await env.from_hub_trip(h1, ist(18), ist(19), auto=False)
    await env.from_hub_trip(h2, ist(18), ist(19))
    await env.runner.drain()
    sugg = await env.alerts("merge_suggested")
    assert "VIT student" in sugg[h2][0] and "Test" in sugg[h1][0]
    r = await api.post("/search", json=watch_body())
    hosts = {t["trip_id"]: t["host"] for t in r.json()["results"]}
    assert (hosts[str(t1)]["full_name"], hosts[str(t1)]["avatar_url"]) == ("VIT student", None)
    assert "Test User" in {h["full_name"] for h in hosts.values()}


async def test_estimate_prices_an_auto(env, api, monkeypatch):
    from app.api import estimate

    monkeypatch.setattr(estimate, "get_pool", lambda: env.pool)
    body = watch_body(origin={"lat": VIT[0], "lng": VIT[1]}, destination={"lat": 12.9714, "lng": 79.1376})
    r = await api.post("/estimate", json=body | {"vehicle": "auto", "people": 3, "direction": "to_hub"})
    assert r.status_code == 200, r.text
    assert 0 < r.json()["per_head_low"] <= r.json()["per_head_high"] <= 100


async def test_estimate_returns_the_route_line_for_the_map(env, api, monkeypatch):
    from app.api import estimate

    async def route(*_args):
        return RouteResult(5000, 600, "_p~iF~ps|U", False)

    monkeypatch.setattr(estimate, "get_pool", lambda: env.pool)
    monkeypatch.setattr(estimate, "estimate_route", route)
    r = await api.post("/estimate", json=watch_body() | {"direction": "to_hub"})
    assert r.json()["polyline"] == "_p~iF~ps|U"


class IdlePool:
    """A routes client that notes whether any database connection was in use while it was asked."""

    def __init__(self, pool):
        self.pool, self.busy = pool, []

    async def compute(self, *_args):
        self.busy.append(self.pool.get_size() - self.pool.get_idle_size())
        return RouteResult(5000, 600, "line", False)


async def test_no_db_connection_is_held_while_the_route_is_looked_up(env, api, monkeypatch):
    from app.agent import runner
    from app.api import estimate
    from app.services import estimator

    routes = IdlePool(env.pool)
    monkeypatch.setattr(estimate, "get_pool", lambda: env.pool)
    for module in (estimate, runner):
        monkeypatch.setattr(module, "get_routes_client", lambda *_: routes)
    monkeypatch.setattr(estimator, "_cache", {})
    r = await api.post("/estimate", json=watch_body() | {"direction": "to_hub"})
    assert r.status_code == 200 and routes.busy == [0]
    trip = await env.from_hub_trip(await env.user(), ist(6), ist(7))  # another hour, so not the cached answer
    await runner.run_agent(env.pool, trip, "trip_created")
    assert routes.busy == [0, 0]
    assert await env.pool.fetchval("select est_duration_s from public.trips where id = $1", trip) == 600


async def test_deep_health_is_not_a_query_per_request(env, api, monkeypatch):
    from app.api import health

    monkeypatch.setattr(health, "get_pool", lambda: env.pool)
    monkeypatch.setattr(health, "_deep", None)
    assert (await api.get("/health/deep")).json()["queue_depth"] == 0
    await env.from_hub_trip(await env.user())  # queues a job
    assert (await api.get("/health/deep")).json()["queue_depth"] == 0
    monkeypatch.setattr(health, "_deep", None)
    assert (await api.get("/health/deep")).json()["queue_depth"] == 1


async def test_notification_switches_stop_the_push_but_keep_the_alert(env):
    host, rider = await env.user(), await env.user()
    trip = await env.from_hub_trip(host, auto=False)
    await env.rpc(host, "update public.profiles set push_trips = false where id = $1", host)
    await env.rpc(rider, "update public.profiles set push_delays = false where id = $1", rider)
    mid = await env.rpc(rider, "select public.request_join($1, 1, 0)", trip)
    await env.runner.drain()
    assert host in await env.alerts("join_request") and env.pushed("join_request") == []
    await env.rpc(host, "select public.respond_join($1, true)", mid)  # the rider only switched off delays and money
    await env.runner.drain()
    assert len(env.pushed("approved")) == 1
    await env.pool.execute("update public.trips set status = 'awaiting_settlement' where id = $1", trip)
    await env.rpc(host, "select public.submit_settlement($1, 1000, 'ola')", trip)
    await env.runner.drain()
    assert rider in await env.alerts("settle_up") and env.pushed("settle_up") == []
