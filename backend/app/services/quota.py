"""Daily per-provider call budget in public.api_usage. Atomic: concurrent callers can't overshoot."""

import asyncpg

CONSUME_SQL = """
insert into public.api_usage (provider, day, calls) values ($1, current_date, 1)
on conflict (provider, day) do update set calls = api_usage.calls + 1 where api_usage.calls < $2
returning calls
"""


async def try_consume(pool: asyncpg.Pool | asyncpg.Connection, provider: str, budget: int) -> bool:
    """True if a call is allowed (and counted). Committed immediately so a crash can't refund it."""
    if budget <= 0:
        return False
    return await pool.fetchval(CONSUME_SQL, provider, budget) is not None
