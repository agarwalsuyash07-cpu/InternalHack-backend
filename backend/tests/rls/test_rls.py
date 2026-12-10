import os
import uuid

import httpx
import pytest
from conftest import act_as, create_trip, expect_error, make_user, request_join

pytestmark = pytest.mark.db


@pytest.fixture
async def world(conn):
    """A hosts a trip, B is approved, D is pending, C is an outsider."""
    a = await make_user(conn, name="Host A")
    b = await make_user(conn, name="Member B")
    c = await make_user(conn, name="Outsider C")
    d = await make_user(conn, name="Pending D")
    trip = await create_trip(conn, a)
    mb = await request_join(conn, b, trip)
    await act_as(conn, a)
    await conn.execute("select public.respond_join($1, true)", mb)
    await act_as(conn, None)
    md = await request_join(conn, d, trip)
    return {"a": a, "b": b, "c": c, "d": d, "trip": trip, "mb": mb, "md": md}


async def test_user_cannot_read_others_alerts(conn, world):
    for uid in (world["a"], world["b"]):
        await conn.execute(
            "insert into public.alerts (user_id, trip_id, type, title, body, dedupe_key) values ($1,$2,'delay','t','b',$3)",
            uid,
            world["trip"],
            f"test:{uid}",
        )
    await act_as(conn, world["a"])
    owners = {r["user_id"] for r in await conn.fetch("select user_id from public.alerts")}
    assert owners == {world["a"]}
    # Updating someone else's alert touches nothing.
    await conn.execute("update public.alerts set read = true where user_id = $1", world["b"])
    await act_as(conn, None)
    assert await conn.fetchval("select read from public.alerts where user_id = $1", world["b"]) is False


async def test_phone_and_upi_hidden_from_non_members(conn, world):
    await act_as(conn, world["c"])
    assert await conn.fetch("select phone, upi_id from public.profiles where id = $1", world["b"]) == []
    assert await conn.fetch("select * from public.get_member_contacts($1)", world["trip"]) == []
    pub = await conn.fetchrow("select * from public.public_profiles where id = $1", world["b"])
    assert pub["full_name"] == "Member B" and "phone" not in pub.keys() and "upi_id" not in pub.keys()
    # Pending requester is not an approved member either.
    await act_as(conn, world["d"])
    assert await conn.fetch("select * from public.get_member_contacts($1)", world["trip"]) == []
    # Approved member sees approved co-members' contacts only.
    await act_as(conn, world["b"])
    contacts = {r["user_id"]: r for r in await conn.fetch("select * from public.get_member_contacts($1)", world["trip"])}
    assert set(contacts) == {world["a"], world["b"]} and contacts[world["a"]]["phone"]


async def test_pending_members_hidden_from_non_hosts(conn, world):
    await act_as(conn, world["c"])
    assert await conn.fetch("select id from public.trip_members where trip_id = $1", world["trip"]) == []
    await act_as(conn, world["b"])
    seen = {r["user_id"] for r in await conn.fetch("select user_id from public.trip_members where trip_id = $1", world["trip"])}
    assert seen == {world["a"], world["b"]}
    await act_as(conn, world["a"])
    seen = {r["user_id"] for r in await conn.fetch("select user_id from public.trip_members where trip_id = $1", world["trip"])}
    assert world["d"] in seen


async def test_non_host_cannot_approve(conn, world):
    await act_as(conn, world["b"])
    async with expect_error(conn, "NOT_HOST"):
        await conn.execute("select public.respond_join($1, true)", world["md"])


async def test_non_member_cannot_read_agent_events(conn, world):
    await conn.execute(
        "insert into public.agent_events (trip_id, run_id, step, summary) values ($1, $2, 'load_state', 'x')",
        world["trip"],
        uuid.uuid4(),
    )
    await act_as(conn, world["c"])
    assert await conn.fetch("select id from public.agent_events where trip_id = $1", world["trip"]) == []
    await act_as(conn, world["d"])
    assert await conn.fetch("select id from public.agent_events where trip_id = $1", world["trip"]) == []
    await act_as(conn, world["b"])
    assert len(await conn.fetch("select id from public.agent_events where trip_id = $1", world["trip"])) == 1


async def test_direct_writes_are_denied(conn, world):
    await act_as(conn, world["a"])
    async with expect_error(conn, "permission denied"):
        await conn.execute("update public.trips set status = 'cancelled' where id = $1", world["trip"])
    async with expect_error(conn, "permission denied"):
        await conn.execute("update public.trip_members set status = 'approved' where id = $1", world["md"])
    async with expect_error(conn, "permission denied"):
        await conn.execute("insert into public.jobs (type, idempotency_key) values ('notify', 'x')")
    async with expect_error(conn, "permission denied"):
        await conn.execute("select * from public.push_tokens")
    # Whitelisted column update by host works; by non-host changes nothing.
    await conn.execute("update public.trips set pickup_point = 'Main gate' where id = $1", world["trip"])
    await act_as(conn, world["b"])
    await conn.execute("update public.trips set pickup_point = 'Hacked' where id = $1", world["trip"])
    await act_as(conn, None)
    assert await conn.fetchval("select pickup_point from public.trips where id = $1", world["trip"]) == "Main gate"


async def test_anon_sees_nothing(conn, world):
    await conn.execute("set local role anon")
    async with expect_error(conn, "permission denied"):
        await conn.execute("select * from public.trips")


async def test_hook_rejects_non_vit_email(conn):
    rejected = await conn.fetchval("select public.hook_vit_only_signup($1::jsonb)", {"user": {"email": "someone@gmail.com"}})
    assert rejected["error"]["message"] == "Only VIT student accounts can sign in."
    assert rejected["error"]["http_code"] == 403
    for bad in ("x@vitstudent.ac.in.evil.com", "x@vit.ac.in", "x@evil-vitstudent.ac.in"):
        r = await conn.fetchval("select public.hook_vit_only_signup($1::jsonb)", {"user": {"email": bad}})
        assert "error" in r, bad
    ok = await conn.fetchval("select public.hook_vit_only_signup($1::jsonb)", {"user": {"email": "A.B2023@VITstudent.ac.in"}})
    assert ok == {}


async def test_non_vit_user_insert_blocked(conn):
    async with expect_error(conn, "Only VIT student accounts"):
        await make_user(conn, email="intruder@gmail.com")


async def test_non_vit_signup_via_auth_api():
    url, anon = os.getenv("SUPABASE_URL", "http://127.0.0.1:44321"), os.getenv("SUPABASE_ANON_KEY")
    if not anon:
        pytest.skip("SUPABASE_ANON_KEY not set")
    async with httpx.AsyncClient(timeout=10) as client:
        r = await client.post(
            f"{url}/auth/v1/signup",
            headers={"apikey": anon},
            json={"email": f"x{uuid.uuid4().hex[:8]}@gmail.com", "password": "Passw0rd!x"},
        )
    assert r.status_code in (400, 403, 422), r.text
    assert "Only VIT student accounts can sign in." in r.text


async def test_route_watches_own_only(conn):
    a, b = await make_user(conn), await make_user(conn)
    wid = await conn.fetchval(
        """insert into public.route_watches (user_id, origin_lat, origin_lng, dest_cluster, date, time)
           values ($1, 12.9692, 79.1559, 'MAA', current_date + 2, now() + interval '2 days') returning id""",
        a,
    )
    await act_as(conn, b)
    assert await conn.fetch("select * from public.route_watches where id = $1", wid) == []
    await conn.execute("delete from public.route_watches where id = $1", wid)  # matches nothing for b
    async with expect_error(conn, "permission denied"):
        await conn.execute(
            """insert into public.route_watches (user_id, origin_lat, origin_lng, dest_cluster, date, time)
               values ($1, 12.97, 79.15, 'MAA', current_date + 2, now())""",
            b,
        )
    await act_as(conn, a)
    assert len(await conn.fetch("select * from public.route_watches where id = $1", wid)) == 1
    await conn.execute("delete from public.route_watches where id = $1", wid)
    await act_as(conn, None)
    assert await conn.fetchval("select count(*) from public.route_watches where id = $1", wid) == 0


async def test_merge_proposals_hosts_only(conn):
    a, b, c = await make_user(conn), await make_user(conn), await make_user(conn)
    t1 = await create_trip(conn, a, hours_ahead=24 * 8)
    t2 = await create_trip(conn, b, hours_ahead=24 * 8)
    await conn.execute("select private.propose_merges($1)", t2)
    for uid, n in ((a, 1), (b, 1), (c, 0)):
        await act_as(conn, uid)
        assert await conn.fetchval("select count(*) from public.merge_proposals where drop_trip_id = $1", t2) == n
    await act_as(conn, a)
    async with expect_error(conn, "permission denied"):
        await conn.execute("update public.merge_proposals set keep_ok = true where drop_trip_id = $1", t2)
    assert t1


async def riders(conn, uid, trip) -> list[dict]:
    await act_as(conn, uid)
    rows = [dict(r) for r in await conn.fetch("select * from public.trip_riders($1::uuid[])", [trip])]
    await act_as(conn, None)
    return rows


async def test_trip_riders_shows_first_names_of_approved_riders_only(conn, world):
    rows = await riders(conn, world["c"], world["trip"])
    assert [(r["first_name"], r["gender"], r["role"], r["seats"]) for r in rows] == [
        ("Host", "male", "host", 1),
        ("Member", "male", "member", 1),
    ]
    assert set(rows[0]) == {"trip_id", "first_name", "gender", "role", "seats"}
    # Once the trip is over, only the people on it can look.
    await conn.execute("update public.trips set status = 'settled' where id = $1", world["trip"])
    assert await riders(conn, world["c"], world["trip"]) == []
    assert len(await riders(conn, world["b"], world["trip"])) == 2


async def test_hide_profile_masks_name_and_photo_from_strangers(conn, world):
    await conn.execute("update public.profiles set avatar_url = 'http://pic' where id = $1", world["a"])
    await act_as(conn, world["a"])
    await conn.execute("update public.profiles set hide_profile = true where id = $1", world["a"])

    async def profile(uid, of):
        await act_as(conn, uid)
        return tuple(await conn.fetchrow("select full_name, avatar_url from public.public_profiles where id = $1", of))

    assert await profile(world["c"], world["a"]) == ("VIT student", None)
    assert (await riders(conn, world["c"], world["trip"]))[0]["first_name"] == "VIT student"
    # Themselves, a co-rider and someone with a request on their trip still see who it is.
    for uid in (world["a"], world["b"], world["d"]):
        assert await profile(uid, world["a"]) == ("Host A", "http://pic")
    assert (await riders(conn, world["b"], world["trip"]))[0]["first_name"] == "Host"


async def test_hide_profile_between_requesters_and_after_decline(conn, world):
    """A pending requester is known to the host only; a declined one loses sight of a hidden host."""
    await conn.execute("update public.profiles set hide_profile = true where id = any($1::uuid[])", [world["a"], world["d"]])
    seen = "select full_name from public.public_profiles where id = $1"
    await act_as(conn, world["b"])
    assert await conn.fetchval(seen, world["d"]) == "VIT student"
    await act_as(conn, world["a"])
    assert await conn.fetchval(seen, world["d"]) == "Pending D"
    await conn.execute("select public.respond_join($1, false)", world["md"])
    await act_as(conn, world["d"])
    assert await conn.fetchval(seen, world["a"]) == "VIT student"
