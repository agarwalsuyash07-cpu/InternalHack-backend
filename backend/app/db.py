import json

import asyncpg

from app.config import get_settings

_pool: asyncpg.Pool | None = None


async def _init_conn(conn: asyncpg.Connection) -> None:
    for t in ("json", "jsonb"):
        await conn.set_type_codec(t, encoder=json.dumps, decoder=json.loads, schema="pg_catalog")


async def create_pool(dsn: str | None = None) -> asyncpg.Pool:
    s = get_settings()
    # Session-mode pooler (:5432) or direct; transaction mode would break advisory locks.
    return await asyncpg.create_pool(
        dsn or s.database_url, min_size=1, max_size=s.db_pool_max, init=_init_conn, command_timeout=30
    )


async def init_pool() -> asyncpg.Pool:
    global _pool
    if _pool is None:
        _pool = await create_pool()
    return _pool


def get_pool() -> asyncpg.Pool:
    if _pool is None:
        raise RuntimeError("DB pool not initialised")
    return _pool


async def close_pool() -> None:
    global _pool
    if _pool is not None:
        await _pool.close()
        _pool = None


async def get_config(conn: asyncpg.Connection) -> dict:
    rows = await conn.fetch("select key, value from public.app_config")
    return {r["key"]: r["value"] for r in rows}
