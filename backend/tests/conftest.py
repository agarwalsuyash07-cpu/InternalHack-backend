import json
import os
import uuid
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta

import asyncpg
import pytest

from app.db import _init_conn

TEST_DB_URL = os.getenv("TEST_DATABASE_URL", "postgresql://postgres:postgres@127.0.0.1:44322/postgres")


@pytest.fixture(scope="session")
async def db_pool():
    try:
        pool = await asyncpg.create_pool(TEST_DB_URL, min_size=1, max_size=4, init=_init_conn, timeout=5)
    except (OSError, asyncpg.PostgresError) as e:
        pytest.skip(f"local Supabase DB not reachable ({e}); run `npx supabase start`")
    yield pool
    await pool.close()


@pytest.fixture
async def conn(db_pool):
    """Connection inside a transaction that is always rolled back."""
    async with db_pool.acquire() as c:
        tx = c.transaction()
        await tx.start()
        try:
            yield c
        finally:
            await tx.rollback()


async def act_as(conn: asyncpg.Connection, uid: uuid.UUID | None) -> None:
    """Switch to an authenticated user (uid) or back to postgres (None) within the current transaction."""
    await conn.execute("reset role")
    if uid is None:
        return
    claims = json.dumps({"sub": str(uid), "role": "authenticated"})
    await conn.execute("select set_config('request.jwt.claims', $1, true)", claims)
    await conn.execute("set local role authenticated")


async def make_user(
    conn: asyncpg.Connection, gender: str = "male", pref: str = "any", name: str = "Test User", email: str | None = None
) -> uuid.UUID:
    await conn.execute("reset role")
    uid = uuid.uuid4()
    email = email or f"t{uid.hex[:10]}@vitstudent.ac.in"
    await conn.execute(
        """insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
               raw_user_meta_data, created_at, updated_at)
           values ('00000000-0000-0000-0000-000000000000', $1, 'authenticated', 'authenticated', $2, '', now(),
               jsonb_build_object('full_name', $3::text), now(), now())""",
        uid,
        email,
        name,
    )
    await conn.execute(
        "update public.profiles set gender=$2, gender_pref=$3, phone=$4, upi_id=$5 where id=$1",
        uid,
        gender,
        pref,
        f"+91999{uid.int % 10**7:07d}",
        f"{uid.hex[:6]}@oksbi",
    )
    return uid


@asynccontextmanager
async def expect_error(conn: asyncpg.Connection, fragment: str):
    """Assert the block raises a Postgres error containing fragment; rolls back to a savepoint."""
    with pytest.raises(asyncpg.PostgresError) as exc:
        async with conn.transaction():
            yield
    assert fragment in str(exc.value), f"expected {fragment!r} in {exc.value!r}"


def trip_payload(hours_ahead: int = 30, **over) -> dict:
    start = datetime.now(UTC) + timedelta(hours=hours_ahead)
    p = {
        "origin_lat": 12.9692,
        "origin_lng": 79.1559,
        "dest_lat": 12.9941,
        "dest_lng": 80.1709,
        "direction": "to_hub",
        "window_start": start.isoformat(),
        "window_end": (start + timedelta(hours=2)).isoformat(),
        "vehicle": "sedan",
        "seats": 1,
        "bags": 1,
    }
    p.update(over)
    return p


async def create_trip(conn, host: uuid.UUID, **over) -> uuid.UUID:
    await act_as(conn, host)
    trip_id = await conn.fetchval("select public.create_trip($1::jsonb)", trip_payload(**over))
    await act_as(conn, None)
    return trip_id


async def request_join(conn, user: uuid.UUID, trip_id: uuid.UUID, seats: int = 1, bags: int = 0) -> uuid.UUID:
    await act_as(conn, user)
    mid = await conn.fetchval("select public.request_join($1, $2, $3)", trip_id, seats, bags)
    await act_as(conn, None)
    return mid
