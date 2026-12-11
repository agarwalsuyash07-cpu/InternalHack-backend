import asyncio

import pytest
from fastapi import HTTPException

from app import ratelimit
from app.auth import User

ME = User("me", None)


@pytest.fixture
def clock(monkeypatch):
    now = [1000.0]
    ratelimit._calls.clear()
    monkeypatch.setattr(ratelimit.time, "monotonic", lambda: now[0])
    yield now
    ratelimit._calls.clear()


async def blocked_for(dep, user=ME) -> str:
    with pytest.raises(HTTPException) as e:
        await dep(user)
    assert e.value.status_code == 429
    return e.value.headers["Retry-After"]


async def test_minute_limit_frees_up_as_old_calls_age_out(clock):
    dep = ratelimit.rate_limited("x", 2)
    await dep(ME)
    clock[0] += 40
    await dep(ME)
    assert await blocked_for(dep) == "20"  # when the first call turns a minute old
    await dep(User("someone else", None))
    clock[0] += 20
    await dep(ME)


async def test_daily_limit_holds_after_the_minute_passes(clock):
    dep = ratelimit.rate_limited("x", 2, per_day=3)
    for _ in range(3):
        await dep(ME)
        clock[0] += 60
    assert await blocked_for(dep) == str(86_400 - 180)
    clock[0] += 86_400
    await dep(ME)


async def test_pace_spreads_a_burst_out(monkeypatch):
    waits: list[float] = []

    async def sleep(s):
        waits.append(round(s, 3))

    monkeypatch.setattr(ratelimit.time, "monotonic", lambda: 50.0)
    monkeypatch.setattr(asyncio, "sleep", sleep)
    pace = ratelimit.Pace(5)
    for n in (1, 1, 10, 1):
        await pace.wait(n)
    assert waits == [0, 0.2, 0.4, 2.4]
