"""Spec scenarios 1-5, 9, 10 (7 and 8 are settle-up, M4)."""

import httpx
import pytest

from app.clients.travel import ProviderError, TravelStatus
from app.services.fares import FareRange, per_head, rupee_range
from app.services.travel_monitor import run_cycle
from tests.scenarios.conftest import MAS, VIT, FakeTravel, ist, set_mock

pytestmark = pytest.mark.db


async def leave_at(env, trip):
    return await env.pool.fetchval("select leave_at from public.trips where id = $1", trip)


async def jobs(env, type_):
    return await env.pool.fetchval("select count(*) from public.jobs where type = $1", type_)


async def test_1_delay_moves_pickup_and_alerts_each_member_once(env, group):
    await set_mock(env.pool, "12608", 35)
    out = await run_cycle(env.pool, force=True)
    assert out["jobs"] == 1
    await env.runner.drain()
    assert await leave_at(env, group["trip"]) == ist(18, 50)  # A ready 18:00 + 35 + 15
    alerts = await env.alerts("schedule_change")
    assert set(alerts) == {group["host"], group["a"], group["b"]}
    assert all(len(v) == 1 for v in alerts.values())
    assert "Train 12608 delayed 35 min → pickup moved 18:25 → 18:50." in alerts[group["a"]]
    assert len(env.pushed("schedule_change")) == 3
    assert await env.alerts("delay") == {}
    steps = await env.pool.fetch(
        "select step from public.agent_events where trip_id = $1 and run_id = "
        "(select run_id from public.agent_events where trip_id = $1 order by id desc limit 1) order by id",
        group["trip"],
    )
    assert [s["step"] for s in steps][:3] == ["load_state", "refresh_estimates", "recompute_schedule"]
    assert steps[-1]["step"] == "log_and_persist"


async def test_2_long_delay_moves_member_to_compatible_trip(env, group):
    host2 = await env.user()
    trip2 = await env.from_hub_trip(host2, start=ist(21), end=ist(23, 30), auto=False)
    await env.runner.drain()
    await set_mock(env.pool, "12640", 180)
    await run_cycle(env.pool, force=True)
    await env.runner.drain()
    st = await env.pool.fetchval("select status from public.trip_members where id = $1", group["mb"])
    assert st == "needs_regroup"
    new = await env.pool.fetchval("select status from public.trip_members where trip_id = $1 and user_id = $2", trip2, group["b"])
    assert new == "pending"
    regroup = await env.alerts("regroup")
    assert regroup[group["b"]][0].startswith("Train 12640 delayed 180 min, so this trip can't wait.")
    assert "We've found them another trip." in regroup[group["host"]][0]
    assert "needs a seat" in (await env.alerts("join_request"))[host2][-1]
    assert await leave_at(env, group["trip"]) == ist(18, 15)  # A is now the last one out


async def test_2b_long_delay_without_match_suggests_hosting(env, group):
    await set_mock(env.pool, "12640", 180)
    await run_cycle(env.pool, force=True)
    await env.runner.drain()
    regroup = await env.alerts("regroup")
    assert "no other trip fits" in regroup[group["b"]][0]
    assert "suggested they host" in regroup[group["host"]][0]
    assert await env.pool.fetchval("select status from public.trip_members where id = $1", group["mb"]) == "needs_regroup"


async def test_3_member_leaves_fare_recalculated(env, group):
    await env.rpc(group["a"], "select public.leave_trip($1)", group["trip"])
    await env.runner.drain()
    t = await env.pool.fetchrow("select fare_low, fare_high, fare_basis from public.trips where id = $1", group["trip"])
    assert t["fare_low"] and t["fare_high"]
    lo, hi = per_head(FareRange(t["fare_low"], t["fare_high"], t["fare_basis"], 0), 2)
    left = await env.alerts("member_left")
    assert f"Per head is now {rupee_range(lo, hi)}." in left[group["b"]][0]
    assert len(left[group["host"]]) == 1  # from leave_trip itself


async def test_4_duplicate_processing_sends_one_alert_per_user(env, group):
    await set_mock(env.pool, "12608", 35)
    await run_cycle(env.pool, force=True)
    await env.runner.drain()
    sent = len(env.push.sent)
    await env.pool.execute(
        "update public.jobs set status = 'queued', run_after = now() where type in ('travel_status_changed', 'notify')"
    )
    await run_cycle(env.pool, force=True)  # same status again: no new job
    await env.runner.drain()
    assert all(len(v) == 1 for v in (await env.alerts("schedule_change")).values())
    assert len(env.push.sent) == sent


async def test_5_rail_api_down_no_schedule_change(env, group):
    await set_mock(env.pool, "12608", 0, status="down")
    out = await run_cycle(env.pool, force=True)
    assert out["unknown"] == 2 and out["jobs"] == 0  # provider in cooldown: B's train is unknown too
    await env.runner.drain()
    assert await leave_at(env, group["trip"]) == ist(18, 25)
    assert await env.pool.fetchval("select travel_status from public.trip_members where id = $1", group["ma"]) == "unknown"
    assert await env.pool.fetchval("select count(*) from public.status_events where status_text = 'unknown'") == 2
    assert await jobs(env, "travel_status_changed") == 0


async def test_9_quota_exhausted_no_call(env, group):
    await env.pool.execute("insert into public.api_usage (provider, day, calls) values ('railradar', current_date, 3)")
    rail = FakeTravel("railradar", TravelStatus(90, 90, "ok", "running"))
    out = await run_cycle(env.pool, {"train": [rail], "flight": []}, force=True)
    assert rail.calls == [] and out["unknown"] == 2 and out["jobs"] == 0
    assert await leave_at(env, group["trip"]) == ist(18, 25)
    assert await env.pool.fetchval("select calls from public.api_usage where provider = 'railradar'") == 3


async def test_10_provider_429_falls_back_to_the_next_once(env):
    host, f = await env.user(), await env.user()
    trip = await env.from_hub_trip(host)
    await env.join(f, trip, "flight", "6E123", ist(18))
    await env.runner.drain()
    first = FakeTravel("first", error=ProviderError("http 429", retryable=True, status_code=429))
    second = FakeTravel("second", TravelStatus(30, 40, "ok", "En Route"))
    out = await run_cycle(env.pool, {"train": [], "flight": [first, second]}, force=True)
    assert first.calls == ["6E123"] and second.calls == ["6E123"] and out["jobs"] == 1
    assert await env.pool.fetchval("select provider from public.status_events order by id desc limit 1") == "second"
    assert await env.pool.fetchval("select latest_delay_min from public.trip_members where user_id = $1", f) == 40  # arrival leg
    await run_cycle(env.pool, {"train": [], "flight": [first, second]}, force=True)
    assert first.calls == ["6E123"]  # cooling down after 429


async def test_trip_tick_moves_to_settlement_and_asks_host(env, group):
    await env.pool.execute("update public.trips set leave_at = now() - interval '8 hours' where id = $1", group["trip"])
    out = await run_cycle(env.pool)
    assert out["ticks"] == 1
    await env.runner.drain()
    assert await env.pool.fetchval("select status from public.trips where id = $1", group["trip"]) == "awaiting_settlement"
    assert (await env.alerts("settle_up"))[group["host"]][0].startswith("Enter the fare")


async def test_demo_override_beats_real_provider(env, group):
    from app.clients.travel import MockTravelClient

    rail = FakeTravel("railradar", TravelStatus(0, 0, "ok", "running"))
    chain = {"train": [MockTravelClient(env.pool, "train", "demo", override=True), rail], "flight": []}
    await set_mock(env.pool, "12608", 35)
    out = await run_cycle(env.pool, chain, force=True)
    assert rail.calls == ["12640"] and out["jobs"] == 1  # 12608 came from the demo row, 12640 from the provider


async def test_tomtom_stops_at_its_daily_budget(env, monkeypatch):
    from app.clients import routes_api

    class S:
        routes_provider, tomtom_api_key = "tomtom", "k"

    body = {"routes": [{"summary": {"lengthInMeters": 1000, "travelTimeInSeconds": 60}}]}
    http = httpx.AsyncClient(transport=httpx.MockTransport(lambda _: httpx.Response(200, json=body)))
    monkeypatch.setattr(routes_api, "get_settings", lambda: S)
    monkeypatch.setattr(routes_api, "_http", http)
    client = routes_api.get_routes_client(env.pool, {"api_budgets": {"tomtom": 1}})
    assert (await client.compute(*VIT, *MAS)).distance_m == 1000
    with pytest.raises(routes_api.QuotaExceeded):
        await client.compute(*VIT, *MAS)
    assert await env.pool.fetchval("select calls from public.api_usage where provider = 'tomtom'") == 1
