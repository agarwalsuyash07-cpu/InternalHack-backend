"""Job type -> handler. Handlers must be idempotent. Types without a handler stay queued."""

import asyncpg

from app.agent.runner import run_agent
from app.db import get_config
from app.jobs.runner import Handler
from app.services.fares import recompute_trip_fare
from app.services.notifier import handle_notify, handle_push_receipts


async def _agent(pool: asyncpg.Pool, job: dict) -> None:
    p = job["payload"]
    if job["type"] == "join_requested" and p.get("status") != "approved":
        return  # pending requests change nothing until the host approves (member_changed)
    if job["type"] == "member_changed" and p.get("old_status") == "pending" and p.get("new_status") != "approved":
        return
    await run_agent(pool, p["trip_id"], job["type"], p, event=f"{job['type']}:{job['id']}")


async def _fare_reported(pool: asyncpg.Pool, job: dict) -> None:
    async with pool.acquire() as conn, conn.transaction():
        cfg = await get_config(conn)
        trips = await conn.fetch(
            # Lock in id order so concurrent fare jobs on one route can't deadlock.
            "select id from public.trips where route_key = $1 and status in ('open', 'full') order by id for update",
            job["payload"]["route_key"],
        )
        for t in trips:
            await recompute_trip_fare(conn, t["id"], cfg)


HANDLERS: dict[str, Handler] = {
    "trip_created": _agent,
    "join_requested": _agent,
    "member_changed": _agent,
    "travel_status_changed": _agent,
    "trip_tick": _agent,
    "fare_reported": _fare_reported,
    "notify": handle_notify,
    "push_receipts": handle_push_receipts,
}
