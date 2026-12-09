"""One agent run per trip at a time, in one transaction: steps chosen by router, checkpoint + agent_events per step."""

import logging
import uuid
from uuid import UUID

import asyncpg

from app.agent.router import next_step
from app.agent.state import TripState
from app.agent.steps import STEPS, Ctx
from app.clients.routes_api import get_routes_client
from app.db import get_config
from app.log import run_id as run_id_var
from app.services.scheduler_math import Buffers

log = logging.getLogger("agent")

CHECKPOINT_SQL = """
insert into public.trip_state (trip_id, state, version) values ($1, $2, 1)
on conflict (trip_id) do update set state = excluded.state, version = trip_state.version + 1, updated_at = now()
where trip_state.version = $3
returning version
"""


class StaleStateError(Exception):
    pass


async def _checkpoint(conn: asyncpg.Connection, s: TripState, version: int) -> int:
    v = await conn.fetchval(CHECKPOINT_SQL, UUID(s.trip_id), s.model_dump(mode="json"), version)
    if v is None:
        raise StaleStateError(f"trip_state moved past version {version}")
    return v


async def run_agent(
    pool: asyncpg.Pool, trip_id: str, trigger: str, payload: dict | None = None, event: str | None = None
) -> TripState:
    s = TripState(run_id=str(uuid.uuid4()), trigger=trigger, trip_id=str(trip_id), payload=payload or {}, event=event)
    token = run_id_var.set(s.run_id)
    try:
        async with pool.acquire() as conn, conn.transaction():
            await conn.execute("select pg_advisory_xact_lock(hashtextextended($1, 0))", f"trip:{trip_id}")
            cfg = await get_config(conn)
            ctx = Ctx(conn, cfg, Buffers.from_config(cfg.get("buffers")), get_routes_client())
            prev = await conn.fetchrow(
                "select version, state->'processed' as p from public.trip_state where trip_id = $1", UUID(s.trip_id)
            )
            version = prev["version"] if prev else 0
            s.processed = (prev and prev["p"]) or []
            s.replay = bool(event) and event in s.processed
            step: str | None = "load_state"
            while step:
                summary = await STEPS[step](ctx, s)
                if not s.trip:  # trip deleted: nothing to attach checkpoints or events to
                    log.info("agent skipped", extra={"data": {"trigger": trigger, "reason": summary}})
                    return s
                version = await _checkpoint(conn, s, version)
                await conn.execute(
                    "insert into public.agent_events (trip_id, run_id, step, summary, input, output) "
                    "values ($1, $2, $3, $4, $5, $6)",
                    UUID(s.trip_id),
                    UUID(s.run_id),
                    step,
                    summary,
                    {"trigger": trigger} if step == "load_state" else None,
                    {"proposed": s.proposed_schedule.isoformat() if s.proposed_schedule else None,
                     "infeasible": s.infeasible_members, "messages": len(s.messages_to_send)},
                )  # fmt: skip
                step = next_step(s, step)
        log.info(
            "agent run", extra={"data": {"trigger": trigger, "actions": s.actions_taken, "messages": len(s.messages_to_send)}}
        )
        return s
    finally:
        run_id_var.reset(token)
