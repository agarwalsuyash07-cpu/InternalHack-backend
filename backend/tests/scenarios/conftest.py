"""End-to-end scenarios on the local stack: committed data, real triggers, JobRunner.drain(), mock clients."""

from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone

import pytest

from app.clients import expo_push, llm
from app.clients.travel import ProviderError, TravelStatus
from app.jobs.handlers import HANDLERS
from app.jobs.runner import JobRunner
from app.services import travel_monitor
from tests.conftest import act_as, make_user

IST = timezone(timedelta(hours=5, minutes=30))
DAY = (datetime.now(IST) + timedelta(days=2)).date()
MAS = (13.0827, 80.2757)
VIT = (12.9692, 79.1559)
# Trips cascade to members, alerts, agent_events, trip_state. Wipes seed data: re-run scripts/seed.py afterwards.
CLEAN = """
delete from public.trips; delete from public.jobs; delete from public.status_events; delete from public.api_usage;
delete from public.mock_travel_status; delete from public.push_tokens; delete from public.fare_reports;
"""


def ist(h: int, m: int = 0, day: date = DAY) -> datetime:
    return datetime(day.year, day.month, day.day, h, m, tzinfo=IST)


@dataclass
class Env:
    pool: object
    runner: JobRunner
    push: expo_push.MockPushClient

    async def user(self, gender: str = "male"):
        async with self.pool.acquire() as c:
            uid = await make_user(c, gender=gender)
            await c.execute(
                "insert into public.push_tokens (user_id, expo_token) values ($1, $2)", uid, f"ExponentPushToken[{uid.hex[:12]}]"
            )
        return uid

    async def rpc(self, uid, sql: str, *args):
        async with self.pool.acquire() as c, c.transaction():
            await act_as(c, uid)
            return await c.fetchval(sql, *args)

    async def from_hub_trip(self, host, start=None, end=None, auto=True):
        p = {"origin_lat": MAS[0], "origin_lng": MAS[1], "dest_lat": VIT[0], "dest_lng": VIT[1], "direction": "from_hub",
             "window_start": (start or ist(18)).isoformat(), "window_end": (end or ist(21)).isoformat(),
             "vehicle": "innova", "seats": 1, "bags": 0, "auto_approve": auto}  # fmt: skip
        return await self.rpc(host, "select public.create_trip($1::jsonb)", p)

    async def join(self, uid, trip, ttype: str, no: str, sched: datetime):
        return await self.rpc(uid, "select public.request_join($1, 1, 0, $2, $3, $4, $5)", trip, ttype, no, DAY, sched)

    async def alerts(self, type_: str) -> dict:
        out: dict = {}
        for r in await self.pool.fetch("select user_id, body from public.alerts where type = $1 order by created_at", type_):
            out.setdefault(r["user_id"], []).append(r["body"])
        return out

    def pushed(self, type_: str) -> list[dict]:
        return [m for m in self.push.sent if m["data"]["type"] == type_]


@dataclass
class FakeTravel:
    provider: str
    status: TravelStatus | None = None
    error: ProviderError | None = None
    calls: list = field(default_factory=list)

    async def fetch(self, travel_no, travel_date):
        self.calls.append(travel_no)
        if self.error:
            raise self.error
        return self.status


@pytest.fixture
async def env(db_pool, monkeypatch):
    await db_pool.execute(CLEAN)
    travel_monitor.COOLDOWN.clear()
    push = expo_push.MockPushClient()
    monkeypatch.setattr(expo_push, "_client", push)
    monkeypatch.setattr(llm, "_client", llm.MockLLM())
    yield Env(db_pool, JobRunner(db_pool, HANDLERS), push)
    await db_pool.execute(CLEAN)


@pytest.fixture
async def group(env):
    """from_hub MAS -> VIT, 18:00-21:00 IST: host (no train), A (12608 @18:00), B (12640 @18:10).
    Pickup = B out of the station (18:10 + 15) = 18:25."""
    host, a, b = await env.user(), await env.user(), await env.user()
    trip = await env.from_hub_trip(host)
    ma = await env.join(a, trip, "train", "12608", ist(18))
    mb = await env.join(b, trip, "train", "12640", ist(18, 10))
    await env.runner.drain()
    assert await env.pool.fetchval("select leave_at from public.trips where id = $1", trip) == ist(18, 25)
    return {"host": host, "a": a, "b": b, "trip": trip, "ma": ma, "mb": mb}


async def set_mock(pool, no: str, delay: int, status: str = "running", ttype: str = "train") -> None:
    await pool.execute(
        "insert into public.mock_travel_status (travel_type, travel_no, travel_date, delay_min, status_text) "
        "values ($1, $2, $3, $4, $5) on conflict (travel_type, travel_no, travel_date) do update set "
        "delay_min = excluded.delay_min, status_text = excluded.status_text",
        ttype,
        no,
        DAY,
        delay,
        status,
    )
