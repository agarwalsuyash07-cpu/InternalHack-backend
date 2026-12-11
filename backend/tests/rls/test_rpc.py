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


# --- 1-tap host transfer ---


async def test_leave_trip_hands_host_to_chosen_member(conn):
    a, b = await make_user(conn), await make_user(conn)
    c = await make_user(conn, name="Chosen Host")
    trip = await create_trip(conn, a, auto_approve=True)
    await request_join(conn, b, trip)  # b joined first: the default pick
    await request_join(conn, c, trip)
    await act_as(conn, a)
    await conn.execute("select public.leave_trip($1, $2)", trip, c)
    await act_as(conn, None)
    assert await conn.fetchval("select host_id from public.trips where id = $1", trip) == c
    roles = dict(await conn.fetch("select user_id, role from public.trip_members where trip_id = $1", trip))
    assert roles[c] == "host" and roles[b] == "member" and roles[a] == "member"
    left = [j for j in await jobs_of(conn, "notify") if j["payload"]["type"] == "member_left"]
    p = left[-1]["payload"]["params"]
    assert p["variant"] == "host" and p["new_host_name"] == "Chosen" and p["new_host_id"] == str(c)


async def test_leave_trip_new_host_validation(conn):
    a, b, d, x = [await make_user(conn) for _ in range(4)]
    trip = await create_trip(conn, a)
    mb = await request_join(conn, b, trip)
    await act_as(conn, a)
    await conn.execute("select public.respond_join($1, true)", mb)
    await act_as(conn, None)
    await request_join(conn, d, trip)  # pending
    await act_as(conn, a)
    for bad in (d, x):
        async with expect_error(conn, "BAD_NEW_HOST"):
            await conn.execute("select public.leave_trip($1, $2)", trip, bad)
    await act_as(conn, b)
    async with expect_error(conn, "NOT_HOST"):
        await conn.execute("select public.leave_trip($1, $2)", trip, a)
    await act_as(conn, None)
    assert await conn.fetchval("select host_id from public.trips where id = $1", trip) == a


# --- Merge suggestions (trips 8 days out, clear of the 3-day seed data) ---

FAR = 24 * 8


async def merge_pair(conn, **over2):
    a, b = await make_user(conn, name="Asha Host"), await make_user(conn, name="Bala Host")
    t1 = await create_trip(conn, a, hours_ahead=FAR)
    t2 = await create_trip(conn, b, hours_ahead=over2.pop("hours_ahead", FAR), **over2)
    return a, b, t1, t2


async def fits(conn, keep, drop) -> bool:
    return await conn.fetchval("select private.merge_fits($1, $2)", keep, drop)


async def test_merge_fits_rules(conn):
    a, b, t1, t2 = await merge_pair(conn)
    assert await fits(conn, t1, t2)
    # More than 30 min apart.
    _, _, u1, u2 = await merge_pair(conn, hours_ahead=FAR + 1)
    assert not await fits(conn, u1, u2)
    # Over capacity: 1 + 4 seats into a 4-seat sedan.
    _, _, v1, v2 = await merge_pair(conn, seats=4)
    assert not await fits(conn, v2, v1)
    # Same-gender trip vs a rider of another gender.
    f = await make_user(conn, gender="female")
    m = await make_user(conn, gender="male", pref="same")
    w1 = await create_trip(conn, m, hours_ahead=FAR, gender_pref="same")
    w2 = await create_trip(conn, f, hours_ahead=FAR)
    assert not await fits(conn, w1, w2)
    # Different direction.
    await conn.execute("update public.trips set direction = 'from_hub' where id = $1", t2)
    assert not await fits(conn, t1, t2)
    await conn.execute("update public.trips set direction = 'to_hub' where id = $1", t2)
    # A host already riding on the other trip.
    await request_join(conn, b, t1)
    assert not await fits(conn, t1, t2)


async def test_merge_proposed_once_per_pair(conn):
    a, b, t1, t2 = await merge_pair(conn)
    await conn.execute("select private.propose_merges($1)", t2)
    await conn.execute("select private.propose_merges($1)", t2)
    await conn.execute("select private.propose_merges($1)", t1)
    props = await conn.fetch("select * from public.merge_proposals where $1 in (keep_trip_id, drop_trip_id)", t1)
    assert len(props) == 1 and props[0]["keep_trip_id"] == t1 and props[0]["drop_trip_id"] == t2
    sugg = [j["payload"] for j in await jobs_of(conn, "notify") if j["payload"]["type"] == "merge_suggested"]
    assert sorted((p["user_ids"][0], p["trip_id"]) for p in sugg) == sorted([(str(a), str(t1)), (str(b), str(t2))])
    assert {p["params"]["other_host_id"] for p in sugg} == {str(a), str(b)}


async def proposal(conn, t1, t2):
    await conn.execute("select private.propose_merges($1)", t2)
    return await conn.fetchval("select id from public.merge_proposals where $1 in (keep_trip_id, drop_trip_id)", t2)


async def respond(conn, uid, pid, accept=True) -> str:
    await act_as(conn, uid)
    r = await conn.fetchval("select public.respond_merge($1, $2)", pid, accept)
    await act_as(conn, None)
    return r


async def test_merge_both_accept_moves_members(conn):
    a, b, t1, t2 = await merge_pair(conn)
    c, p = await make_user(conn), await make_user(conn)
    mc = await request_join(conn, c, t2)
    await act_as(conn, b)
    await conn.execute("select public.respond_join($1, true)", mc)
    await act_as(conn, None)
    await request_join(conn, p, t2)  # pending on the kept trip: untouched
    pid = await proposal(conn, t1, t2)
    # t2 now has more riders, so it survives.
    assert await conn.fetchval("select keep_trip_id from public.merge_proposals where id = $1", pid) == t2
    await act_as(conn, c)
    async with expect_error(conn, "NOT_HOST"):
        await conn.execute("select public.respond_merge($1, true)", pid)
    await act_as(conn, None)
    assert await respond(conn, a, pid) == "pending"
    assert await respond(conn, b, pid) == "merged"
    gone = await conn.fetchrow("select status, merged_into from public.trips where id = $1", t1)
    assert gone["status"] == "merged" and gone["merged_into"] == t2
    members = dict(await conn.fetch("select user_id, status from public.trip_members where trip_id = $1 and role = 'member'", t2))
    assert members[a] == "approved" and members[c] == "approved"
    assert await conn.fetchval("select status from public.trip_members where trip_id = $1 and user_id = $2", t2, p) == "pending"
    assert any(
        j["payload"]["trip_id"] == str(t2) and j["payload"]["status"] == "approved" for j in await jobs_of(conn, "join_requested")
    )
    notes = {j["payload"]["type"]: j["payload"] for j in await jobs_of(conn, "notify")}
    assert set(notes["merged"]["user_ids"]) == {str(a), str(b), str(c)}


async def test_merge_drop_trip_pending_requests_declined(conn):
    a, b, t1, t2 = await merge_pair(conn)
    p = await make_user(conn)
    await request_join(conn, p, t2)
    pid = await proposal(conn, t1, t2)  # tie on seats: older t1 survives, t2 goes
    await respond(conn, a, pid)
    assert await respond(conn, b, pid) == "merged"
    assert await conn.fetchval("select status from public.trip_members where trip_id = $1 and user_id = $2", t2, p) == (
        "declined"
    )
    dec = [j["payload"] for j in await jobs_of(conn, "notify") if j["payload"]["type"] == "declined"]
    assert dec[-1]["user_ids"] == [str(p)] and dec[-1]["params"]["variant"] == "merged"


async def test_merge_decline_and_closed(conn):
    a, b, t1, t2 = await merge_pair(conn)
    pid = await proposal(conn, t1, t2)
    assert await respond(conn, b, pid, accept=False) == "declined"
    sugg = [j["payload"] for j in await jobs_of(conn, "notify") if j["payload"]["type"] == "merge_suggested"]
    assert sugg[-1]["user_ids"] == [str(a)] and sugg[-1]["params"]["variant"] == "declined"
    await act_as(conn, a)
    async with expect_error(conn, "PROPOSAL_CLOSED"):
        await conn.execute("select public.respond_merge($1, true)", pid)


async def test_merge_invalid_at_accept(conn):
    a, b, t1, t2 = await merge_pair(conn)
    pid = await proposal(conn, t1, t2)
    await conn.execute("update public.trips set seats_total = 1 where id = $1", t1)  # no longer fits
    assert await respond(conn, a, pid) == "invalid"
    inv = [
        j["payload"]
        for j in await jobs_of(conn, "notify")
        if j["payload"]["type"] == "merge_suggested" and j["payload"]["params"].get("variant") == "invalid"
    ]
    assert sorted(u for p in inv for u in p["user_ids"]) == sorted([str(a), str(b)])
    assert await conn.fetchval("select status from public.trips where id = $1", t2) == "open"


# --- Live day counts ---


async def counts(conn, route=None) -> dict:
    a = await make_user(conn)
    await act_as(conn, a)
    rows = await conn.fetch("select * from public.trip_day_counts($1, 14)", route)
    await act_as(conn, None)
    return {r["day"]: r for r in rows}


async def test_trip_day_counts(conn):
    before = await counts(conn, "VIT->MAA")
    assert len(before) == 14
    a, b = await make_user(conn), await make_user(conn)
    trip = await create_trip(conn, a, hours_ahead=24 * 5, auto_approve=True)
    await request_join(conn, b, trip, seats=2)
    day = await conn.fetchval("select date from public.trips where id = $1", trip)
    await conn.execute(
        "update public.app_config set value = value || to_jsonb($1::text) where key = 'vacation_peak_dates'", str(day)
    )
    after = await counts(conn, "VIT->MAA")
    assert after[day]["trips"] - before[day]["trips"] == 1
    assert after[day]["riders"] - before[day]["riders"] == 3
    assert after[day]["route_trips"] - before[day]["route_trips"] == 1
    assert after[day]["is_peak"] and not before[day]["is_peak"]
    other = await counts(conn, "VIT->BLR")
    assert other[day]["trips"] == after[day]["trips"]  # all-routes total ignores the route filter


KPD = {"dest_lat": 12.9714, "dest_lng": 79.1376}


async def test_auto_runs_only_between_vit_and_katpadi(conn):
    a = await make_user(conn)
    trip = await create_trip(conn, a, vehicle="auto", **KPD)
    row = await conn.fetchrow("select seats_total, bags_total, vehicle from public.trips where id = $1", trip)
    assert tuple(row) == (3, 2, "auto")
    await act_as(conn, a)
    async with expect_error(conn, "AUTO_ROUTE"):
        await conn.fetchval("select public.create_trip($1::jsonb)", trip_payload(vehicle="auto"))


async def test_auto_fare_can_be_settled(conn):
    a, b = await make_user(conn), await make_user(conn)
    trip = await create_trip(conn, a, vehicle="auto", auto_approve=True, **KPD)
    await request_join(conn, b, trip)
    await conn.execute("update public.trips set status = 'awaiting_settlement' where id = $1", trip)
    await act_as(conn, a)
    async with expect_error(conn, "BAD_VEHICLE"):
        await conn.execute("select public.submit_settlement($1, 120, 'other', 'bus')", trip)
    await conn.execute("select public.submit_settlement($1, 120, 'other')", trip)
    await act_as(conn, None)
    assert await conn.fetchval("select vehicle from public.fare_reports where trip_id = $1", trip) == "auto"


async def limits(conn, **over) -> None:
    await conn.execute("update public.app_config set value = value || $1 where key = 'rate_limits'", over)


async def test_hosting_is_limited_per_user_per_hour(conn):
    await limits(conn, create_trip=2)
    a, b = await make_user(conn), await make_user(conn)
    for _ in range(2):
        await create_trip(conn, a)
    await act_as(conn, a)
    async with expect_error(conn, "RATE_LIMITED: "):
        await conn.execute("select public.create_trip($1::jsonb)", trip_payload())
    await create_trip(conn, b)  # someone else's count is their own
    await conn.execute("update private.rate_limits set window_start = now() - interval '61 minutes' where user_id = $1", a)
    await create_trip(conn, a)


async def test_join_and_leave_cannot_be_repeated_to_spam_a_host(conn):
    await limits(conn, join_trip=2)
    host, rider = await make_user(conn), await make_user(conn)
    trip = await create_trip(conn, host)
    for _ in range(2):
        await request_join(conn, rider, trip)
        await act_as(conn, rider)
        await conn.execute("select public.leave_trip($1)", trip)
    async with expect_error(conn, "RATE_LIMITED: "):
        await conn.execute("select public.request_join($1)", trip)


async def test_host_answers_do_not_count_as_joins(conn):
    await limits(conn, join_trip=1)
    host = await make_user(conn)
    trip = await create_trip(conn, host)
    for _ in range(2):
        member = await request_join(conn, await make_user(conn), trip)
        await act_as(conn, host)
        await conn.execute("select public.respond_join($1, true)", member)


async def test_push_tokens_are_limited(conn):
    await limits(conn, push_token=2)
    await act_as(conn, await make_user(conn))
    for i in range(2):
        await conn.execute("select public.register_push_token($1)", f"ExponentPushToken[rl{i}]")
    async with expect_error(conn, "RATE_LIMITED: "):
        await conn.execute("select public.register_push_token('ExponentPushToken[rl9]')")


async def test_worker_writes_are_not_limited(conn):
    await limits(conn, create_trip=0)
    host = await make_user(conn)
    await conn.execute("select set_config('request.jwt.claims', '', true)")
    await conn.execute(
        "insert into public.trips (host_id, origin_lat, origin_lng, dest_lat, dest_lng, route_key, direction, date, "
        "window_start, window_end, vehicle, seats_total, bags_total) values ($1, 12.97, 79.16, 12.99, 80.17, 'VIT->MAA', "
        "'to_hub', current_date, now(), now() + interval '1 hour', 'sedan', 4, 3)",
        host,
    )
