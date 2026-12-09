"""Scenarios 7 and 8: settle-up split, fare data point, payment flow."""

import asyncpg
import pytest

from tests.scenarios.conftest import ist

pytestmark = pytest.mark.db


async def settle_ready(env, group):
    await env.pool.execute("update public.trips set status = 'awaiting_settlement' where id = $1", group["trip"])


async def test_7_settle_up_splits_records_fare_and_updates_route(env, group):
    other_host = await env.user()
    other = await env.from_hub_trip(other_host, start=ist(19), end=ist(22))
    route = await env.pool.fetchval("select route_key from public.trips where id = $1", group["trip"])
    for amt in (1800, 1900, 2000, 2100):
        await env.pool.execute(
            "insert into public.fare_reports (route_key, provider, vehicle, amount, travelled_at, daypart, daytype, source) "
            "values ($1, 'ola', 'innova', $2, $3, 'evening', 'weekday', 'seed')",
            route,
            amt,
            ist(18),
        )
    await env.runner.drain()
    assert await env.pool.fetchval("select fare_basis from public.trips where id = $1", other) != "paid_fares"

    await settle_ready(env, group)
    await env.rpc(group["host"], "select public.submit_settlement($1, 1000, 'uber')", group["trip"])
    await env.runner.drain()

    rows = await env.pool.fetch(
        "select m.user_id, s.amount, s.status from public.settlements s join public.trip_members m on m.id = s.member_id "
        "where s.trip_id = $1",
        group["trip"],
    )
    split = {r["user_id"]: (r["amount"], r["status"]) for r in rows}
    assert split == {group["host"]: (334, "confirmed"), group["a"]: (333, "pending"), group["b"]: (333, "pending")}
    rep = await env.pool.fetchrow("select amount, source, provider from public.fare_reports where trip_id = $1", group["trip"])
    assert tuple(rep) == (1000, "settle_up", "uber")
    t = await env.pool.fetchrow("select fare_basis, fare_n from public.trips where id = $1", other)
    assert (t["fare_basis"], t["fare_n"]) == ("paid_fares", 5)  # the new data point reached other trips on the route
    owe = await env.alerts("settle_up")
    assert owe[group["a"]] == ["You owe ₹333 for the MAS → VIT trip."] and group["host"] not in owe

    for who in ("a", "b"):
        sid = await env.pool.fetchval(
            "select s.id from public.settlements s join public.trip_members m on m.id = s.member_id where m.user_id = $1",
            group[who],
        )
        await env.rpc(group[who], "select public.mark_paid($1)", sid)
        await env.rpc(group["host"], "select public.confirm_paid($1)", sid)
    await env.runner.drain()
    assert await env.pool.fetchval("select status from public.trips where id = $1", group["trip"]) == "settled"
    pay = await env.alerts("payment")
    assert len(pay[group["host"]]) == 2 and pay[group["a"]] == ["The host confirmed your ₹333 payment."]


@pytest.mark.parametrize(
    "split",
    [
        {"host": 500, "a": 300, "b": 100},  # sums to 900
        {"host": 500, "a": 500},  # member missing
        {"host": 400, "a": 300.5, "b": 299.5},  # not whole rupees
    ],
)
async def test_8_bad_custom_split_rejected(env, group, split):
    await settle_ready(env, group)
    ids = {"host": None, "a": group["ma"], "b": group["mb"]}
    ids["host"] = await env.pool.fetchval(
        "select id from public.trip_members where trip_id = $1 and role = 'host'", group["trip"]
    )
    payload = {str(ids[k]): v for k, v in split.items()}
    with pytest.raises(asyncpg.PostgresError, match="SPLIT_MISMATCH"):
        await env.rpc(group["host"], "select public.submit_settlement($1, 1000, 'uber', null, $2::jsonb)", group["trip"], payload)
    assert await env.pool.fetchval("select count(*) from public.settlements where trip_id = $1", group["trip"]) == 0
    assert await env.pool.fetchval("select count(*) from public.fare_reports where trip_id = $1", group["trip"]) == 0


async def test_custom_split_that_sums_is_accepted(env, group):
    await settle_ready(env, group)
    host_m = await env.pool.fetchval("select id from public.trip_members where trip_id = $1 and role = 'host'", group["trip"])
    split = {str(host_m): 0, str(group["ma"]): 700, str(group["mb"]): 300}
    await env.rpc(group["host"], "select public.submit_settlement($1, 1000, 'maya', null, $2::jsonb)", group["trip"], split)
    amounts = await env.pool.fetch("select member_id, amount from public.settlements where trip_id = $1", group["trip"])
    assert {r["member_id"]: r["amount"] for r in amounts} == {host_m: 0, group["ma"]: 700, group["mb"]: 300}
