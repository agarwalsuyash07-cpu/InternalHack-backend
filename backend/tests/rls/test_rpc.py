import pytest
from conftest import act_as, create_trip, expect_error, make_user, request_join, trip_payload

pytestmark = pytest.mark.db


async def jobs_of(conn, type_: str) -> list:
    return await conn.fetch("select * from public.jobs where type = $1 order by id", type_)


async def test_create_trip_sets_route_and_host_and_enqueues(conn):
    a = await make_user(conn)
    trip = await create_trip(conn, a)
    row = await conn.fetchrow("select * from public.trips where id = $1", trip)
    assert row["route_key"] == "VIT->MAA" and row["status"] == "open" and row["seats_total"] == 4
    host = await conn.fetchrow("select * from public.trip_members where trip_id = $1", trip)
    assert host["role"] == "host" and host["status"] == "approved"
    assert any(j["payload"]["trip_id"] == str(trip) for j in await jobs_of(conn, "trip_created"))


async def test_create_trip_validation(conn):
    a = await make_user(conn, gender="undisclosed")
    await act_as(conn, a)
    for over, code in [
        ({"vehicle": "bus"}, "BAD_VEHICLE"),
        ({"seats_total": 9}, "OVER_CAPACITY"),
        ({"gender_pref": "same"}, "GENDER_REQUIRED"),
        ({"dest_lat": 12.9700, "dest_lng": 79.1560}, "SAME_AREA"),
        ({"dest_lat": 20.0, "dest_lng": 70.0}, "UNKNOWN_AREA"),
        ({"travel_type": "flight"}, "TRAVEL_DETAILS_REQUIRED"),
        ({"hours_ahead": -30}, "WINDOW_PAST"),
    ]:
        hours = over.pop("hours_ahead", 30)
        async with expect_error(conn, code):
            await conn.execute("select public.create_trip($1::jsonb)", trip_payload(hours, **over))


async def test_capacity_and_duplicate_and_auto_approve(conn):
    a, b, c = [await make_user(conn) for _ in range(3)]
    trip = await create_trip(conn, a, vehicle="hatchback", seats=2, bags=1, auto_approve=True)
    mb = await request_join(conn, b, trip, seats=2, bags=1)
    assert await conn.fetchval("select status from public.trip_members where id = $1", mb) == "approved"
    assert await conn.fetchval("select status from public.trips where id = $1", trip) == "full"
    await act_as(conn, c)
    async with expect_error(conn, "TRIP_NOT_OPEN"):
        await conn.execute("select public.request_join($1)", trip)
    await act_as(conn, b)
    async with expect_error(conn, "ALREADY_MEMBER"):
        await conn.execute("select public.request_join($1)", trip)


async def test_luggage_capacity(conn):
    a, b = await make_user(conn), await make_user(conn)
    trip = await create_trip(conn, a, vehicle="hatchback", bags=2)
    await act_as(conn, b)
    async with expect_error(conn, "NO_LUGGAGE_SPACE"):
        await conn.execute("select public.request_join($1, 1, 1)", trip)


async def test_gender_rules_both_ways(conn):
    host_f = await make_user(conn, gender="female")
    male = await make_user(conn, gender="male")
    female_same = await make_user(conn, gender="female", pref="same")
    trip_same = await create_trip(conn, host_f, gender_pref="same")
    await act_as(conn, male)
    async with expect_error(conn, "GENDER_MISMATCH"):
        await conn.execute("select public.request_join($1)", trip_same)
    # Requester wants same-gender; trip has a male approved member.
    host_m = await make_user(conn, gender="male")
    trip_any = await create_trip(conn, host_m)
    await act_as(conn, female_same)
    async with expect_error(conn, "GENDER_MISMATCH"):
        await conn.execute("select public.request_join($1)", trip_any)


async def test_respond_join_and_double_handling(conn):
    a, b = await make_user(conn), await make_user(conn)
    trip = await create_trip(conn, a)
    mb = await request_join(conn, b, trip)
    notify = [j for j in await jobs_of(conn, "notify") if j["payload"]["type"] == "join_request"]
    assert notify and notify[0]["payload"]["user_ids"] == [str(a)]
    await act_as(conn, a)
    await conn.execute("select public.respond_join($1, false)", mb)
    async with expect_error(conn, "NOT_PENDING"):
        await conn.execute("select public.respond_join($1, true)", mb)
    await act_as(conn, None)
    changed = await jobs_of(conn, "member_changed")
    assert any(j["payload"]["new_status"] == "declined" for j in changed)
    # Declined users may request again.
    mb2 = await request_join(conn, b, trip)
    assert mb2 == mb


async def test_host_leave_promotes_earliest_member(conn):
    a, b, c = [await make_user(conn) for _ in range(3)]
    trip = await create_trip(conn, a, auto_approve=True)
    await request_join(conn, b, trip)
    await request_join(conn, c, trip)
    await act_as(conn, a)
    await conn.execute("select public.leave_trip($1)", trip)
    await act_as(conn, None)
    assert await conn.fetchval("select host_id from public.trips where id = $1", trip) == b
    roles = dict(await conn.fetch("select user_id, role from public.trip_members where trip_id = $1", trip))
    assert roles[b] == "host" and roles[a] == "member"


async def test_host_leave_alone_cancels(conn):
    a = await make_user(conn)
    trip = await create_trip(conn, a)
    await act_as(conn, a)
    await conn.execute("select public.leave_trip($1)", trip)
    await act_as(conn, None)
    assert await conn.fetchval("select status from public.trips where id = $1", trip) == "cancelled"


async def test_cancel_trip_host_only_and_alerts(conn):
    a, b = await make_user(conn), await make_user(conn)
    trip = await create_trip(conn, a, auto_approve=True)
    await request_join(conn, b, trip)
    await act_as(conn, b)
    async with expect_error(conn, "NOT_HOST"):
        await conn.execute("select public.cancel_trip($1)", trip)
    await act_as(conn, a)
    await conn.execute("select public.cancel_trip($1)", trip)
    await act_as(conn, None)
    cancel = [j for j in await jobs_of(conn, "notify") if j["payload"]["type"] == "cancelled"]
    assert cancel and cancel[0]["payload"]["user_ids"] == [str(b)]


async def _settle_ready_trip(conn, n_members: int = 2):
    users = [await make_user(conn) for _ in range(n_members + 1)]
    trip = await create_trip(conn, users[0], auto_approve=True, vehicle="suv")
    mids = [await request_join(conn, u, trip) for u in users[1:]]
    await conn.execute("update public.trips set status = 'awaiting_settlement' where id = $1", trip)
    return users, trip, mids


async def test_equal_split_remainder_to_host_and_fare_report(conn):
    users, trip, mids = await _settle_ready_trip(conn, 2)
    await act_as(conn, users[0])
    await conn.execute("select public.submit_settlement($1, 3001, 'uber')", trip)
    await act_as(conn, None)
    rows = await conn.fetch(
        "select s.amount, s.status, m.role from public.settlements s join public.trip_members m on m.id = s.member_id "
        "where s.trip_id = $1",
        trip,
    )
    by_role = sorted((r["role"], r["amount"], r["status"]) for r in rows)
    assert by_role == [("host", 1001, "confirmed"), ("member", 1000, "pending"), ("member", 1000, "pending")]
    fr = await conn.fetchrow("select * from public.fare_reports where trip_id = $1", trip)
    assert fr["amount"] == 3001 and fr["source"] == "settle_up" and fr["route_key"] == "VIT->MAA"
    assert await jobs_of(conn, "fare_reported")
    await act_as(conn, users[0])
    async with expect_error(conn, "ALREADY_SUBMITTED"):
        await conn.execute("select public.submit_settlement($1, 3001, 'uber')", trip)


async def test_custom_split_must_sum_to_total(conn):
    users, trip, mids = await _settle_ready_trip(conn, 1)
    host_mid = await conn.fetchval("select id from public.trip_members where trip_id = $1 and role = 'host'", trip)
    await act_as(conn, users[0])
    async with expect_error(conn, "SPLIT_MISMATCH"):
        await conn.execute(
            "select public.submit_settlement($1, 1000, 'ola', null, $2::jsonb)",
            trip,
            {str(host_mid): 400, str(mids[0]): 500},
        )
    async with expect_error(conn, "SPLIT_MISMATCH"):
        await conn.execute("select public.submit_settlement($1, 1000, 'ola', null, $2::jsonb)", trip, {str(host_mid): 1000})
    await conn.execute(
        "select public.submit_settlement($1, 1000, 'ola', null, $2::jsonb)",
        trip,
        {str(host_mid): 300, str(mids[0]): 700},
    )


async def test_mark_and_confirm_paid_settles_trip(conn):
    users, trip, mids = await _settle_ready_trip(conn, 1)
    await act_as(conn, users[0])
    await conn.execute("select public.submit_settlement($1, 2000, 'maya')", trip)
    await act_as(conn, None)
    sid = await conn.fetchval("select id from public.settlements where member_id = $1", mids[0])
    await act_as(conn, users[0])
    async with expect_error(conn, "NOT_YOUR_SETTLEMENT"):
        await conn.execute("select public.mark_paid($1)", sid)
    await act_as(conn, users[1])
    await conn.execute("select public.mark_paid($1)", sid)
    async with expect_error(conn, "NOT_HOST"):
        await conn.execute("select public.confirm_paid($1)", sid)
    await act_as(conn, users[0])
    await conn.execute("select public.confirm_paid($1)", sid)
    await act_as(conn, None)
    assert await conn.fetchval("select status from public.trips where id = $1", trip) == "settled"


async def test_register_push_token(conn):
    a, b = await make_user(conn), await make_user(conn)
    await act_as(conn, a)
    async with expect_error(conn, "BAD_TOKEN"):
        await conn.execute("select public.register_push_token('nope')")
    await conn.execute("select public.register_push_token('ExponentPushToken[abc123]')")
    await act_as(conn, b)
    await conn.execute("select public.register_push_token('ExponentPushToken[abc123]')")
    await act_as(conn, None)
    assert await conn.fetchval("select user_id from public.push_tokens where expo_token = 'ExponentPushToken[abc123]'") == b


async def test_job_idempotency_key_dedupes(conn):
    await conn.execute("select private.enqueue_job('notify', '{}'::jsonb, 'dup-key')")
    await conn.execute("select private.enqueue_job('notify', '{}'::jsonb, 'dup-key')")
    assert await conn.fetchval("select count(*) from public.jobs where idempotency_key = 'dup-key'") == 1


async def test_unregister_push_token_only_own(conn):
    a, b = await make_user(conn), await make_user(conn)
    await act_as(conn, a)
    await conn.execute("select public.register_push_token('ExponentPushToken[sign-out]')")
    await act_as(conn, b)  # someone else's token is left alone
    await conn.execute("select public.unregister_push_token('ExponentPushToken[sign-out]')")
    await act_as(conn, None)
    assert await conn.fetchval("select count(*) from public.push_tokens where expo_token = 'ExponentPushToken[sign-out]'") == 1
    await act_as(conn, a)
    await conn.execute("select public.unregister_push_token('ExponentPushToken[sign-out]')")
    await conn.execute("select public.unregister_push_token('ExponentPushToken[never-registered]')")  # no error
    await act_as(conn, None)
    assert await conn.fetchval("select count(*) from public.push_tokens where expo_token = 'ExponentPushToken[sign-out]'") == 0


async def test_remove_member_host_only_and_notifies(conn):
    a, b, c = [await make_user(conn) for _ in range(3)]
    trip = await create_trip(conn, a, auto_approve=True)
    mb = await request_join(conn, b, trip)
    mc = await request_join(conn, c, trip)
    ma = await conn.fetchval("select id from public.trip_members where trip_id = $1 and user_id = $2", trip, a)
    await act_as(conn, b)
    async with expect_error(conn, "NOT_HOST"):
        await conn.execute("select public.remove_member($1)", mc)
    await act_as(conn, a)
    async with expect_error(conn, "CANNOT_REMOVE_HOST"):
        await conn.execute("select public.remove_member($1)", ma)
    await conn.execute("select public.remove_member($1)", mb)
    async with expect_error(conn, "NOT_REMOVABLE"):
        await conn.execute("select public.remove_member($1)", mb)
    await act_as(conn, None)
    assert await conn.fetchval("select status from public.trip_members where id = $1", mb) == "removed"
    removed = [j for j in await jobs_of(conn, "notify") if j["payload"]["type"] == "declined"]
    assert removed and removed[-1]["payload"]["user_ids"] == [str(b)]
    assert removed[-1]["payload"]["params"]["variant"] == "removed"
    # The agent re-plans and tells the rest (member_changed approved -> removed).
    assert any(j["payload"]["new_status"] == "removed" for j in await jobs_of(conn, "member_changed"))
