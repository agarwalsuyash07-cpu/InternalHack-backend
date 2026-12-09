"""Adaptive travel polling: one fetch per (type, no, date) per cycle, quota-guarded, never reschedules on missing data."""

import logging
import time
from collections import defaultdict
from datetime import UTC, datetime

import asyncpg

from app.api.health import STATE
from app.clients.travel import ProviderError, TravelClient, TravelStatus, get_travel_clients
from app.db import get_config
from app.services.polling import PollCfg, is_due
from app.services.quota import try_consume

log = logging.getLogger("monitor")
COOLDOWN_S = 600
# shortcut: in-process provider backoff after 429/5xx; fine for one worker container.
COOLDOWN: dict[str, float] = {}

ITEMS_SQL = """
select m.id as member_id, m.trip_id, m.travel_type, m.travel_no, m.travel_date, m.scheduled_time,
       m.latest_delay_min, m.travel_status, t.direction,
       (select max(e.fetched_at) from public.status_events e
        where e.travel_type = m.travel_type and e.travel_no = m.travel_no and e.travel_date = m.travel_date) as last_fetch
from public.trip_members m join public.trips t on t.id = m.trip_id
where m.status = 'approved' and m.travel_type <> 'none' and t.status in ('open', 'full', 'confirmed')
order by m.scheduled_time
"""

TICK_SQL = """
select count(*) from (
select private.enqueue_job('trip_tick', jsonb_build_object('trip_id', t.id), 'trip_tick:' || t.id)
from public.trips t
where t.status in ('open', 'full', 'confirmed')
  and coalesce(t.leave_at, t.window_end) + make_interval(secs => coalesce(t.est_duration_s, 0))
      + make_interval(mins => $1) < now()) s
"""


def leg_of(direction: str) -> str:
    return "departure" if direction == "to_hub" else "arrival"


async def fetch_item(
    pool: asyncpg.Pool, chain: list[TravelClient], no: str, day, budgets: dict
) -> tuple[str | None, TravelStatus | None, str]:
    """Try providers in order, each at most once. Returns (provider, status, failure reasons)."""
    reasons: list[str] = []
    for c in chain:
        if COOLDOWN.get(c.provider, 0) > time.monotonic():
            reasons.append(f"{c.provider}:cooldown")
            continue
        budget = budgets.get(c.provider)
        if budget is not None and not await try_consume(pool, c.provider, int(budget)):
            reasons.append(f"{c.provider}:quota")
            continue
        try:
            return c.provider, await c.fetch(no, day), ""
        except LookupError:
            continue  # demo override has no row: ask the real provider
        except ProviderError as e:
            reasons.append(f"{c.provider}:{e.status_code or e}")
            if not e.retryable:
                break  # train/flight not found: a fallback won't know either
            COOLDOWN[c.provider] = time.monotonic() + COOLDOWN_S
    return None, None, ";".join(reasons)


async def _apply(conn: asyncpg.Connection, key: tuple, rows: list, provider: str, st: TravelStatus, threshold: int) -> int:
    ttype, no, day = key
    await conn.execute(
        "insert into public.status_events (provider, travel_type, travel_no, travel_date, delay_min, status_text, raw) "
        "values ($1, $2, $3, $4, $5, $6, $7)",
        provider,
        ttype,
        no,
        day,
        st.dep_delay_min if st.dep_delay_min is not None else st.arr_delay_min,
        st.status_text or st.status,
        st.raw,
    )
    jobs = 0
    for r in rows:
        new = st.delay_for(leg_of(r["direction"]))
        new = r["latest_delay_min"] if new is None else new
        await conn.execute(
            "update public.trip_members set latest_delay_min = $2, travel_status = $3 "
            "where id = $1 and (latest_delay_min, travel_status) is distinct from ($2, $3)",
            r["member_id"],
            new,
            st.status,
        )
        cancelled_now = st.status == "cancelled" and r["travel_status"] != "cancelled"
        if abs(new - r["latest_delay_min"]) >= threshold or cancelled_now:
            payload = {"trip_id": str(r["trip_id"]), "member_id": str(r["member_id"]), "travel_no": no,
                       "travel_date": day.isoformat(), "delay_min": new, "old_delay_min": r["latest_delay_min"],
                       "status": st.status}  # fmt: skip
            await conn.execute(
                "select private.enqueue_job('travel_status_changed', $1, $2)",
                payload,
                f"travel_status_changed:{r['trip_id']}:{no}:{day.isoformat()}:{new}:{st.status}",
            )
            jobs += 1
    return jobs


async def _mark_unknown(conn: asyncpg.Connection, key: tuple, rows: list, reason: str) -> None:
    ttype, no, day = key
    await conn.execute(
        "insert into public.status_events (provider, travel_type, travel_no, travel_date, status_text, raw) "
        "values ($1, $2, $3, $4, 'unknown', $5)",
        reason.split(":")[0] or "none",
        ttype,
        no,
        day,
        {"error": reason},
    )
    await conn.execute(
        "update public.trip_members set travel_status = 'unknown' where id = any($1::uuid[]) and travel_status = 'ok'",
        [r["member_id"] for r in rows],
    )


async def run_cycle(
    pool: asyncpg.Pool, clients: dict[str, list[TravelClient]] | None = None, now: datetime | None = None, force: bool = False
) -> dict:
    now = now or datetime.now(UTC)
    clients = clients or get_travel_clients(pool)
    async with pool.acquire() as conn:
        cfg = await get_config(conn)
        rows = await conn.fetch(ITEMS_SQL)
    pcfg, budgets = PollCfg.from_config(cfg.get("polling")), cfg.get("api_budgets") or {}
    threshold = int(cfg.get("delay_change_threshold_min", 10))
    items: dict[tuple, list] = defaultdict(list)
    for r in rows:  # already ordered by scheduled_time: soonest items get the quota first
        items[(r["travel_type"], r["travel_no"], r["travel_date"])].append(r)
    out = {"items": len(items), "fetched": 0, "unknown": 0, "jobs": 0}
    for key, group in items.items():
        due = force or any(
            is_due(
                now, r["scheduled_time"], r["latest_delay_min"], leg_of(r["direction"]), r["travel_status"], r["last_fetch"], pcfg
            )
            for r in group
        )
        if not due:
            continue
        provider, st, reason = await fetch_item(pool, clients.get(key[0], []), key[1], key[2], budgets)
        async with pool.acquire() as conn, conn.transaction():
            if st is None:
                await _mark_unknown(conn, key, group, reason)
                out["unknown"] += 1
                log.warning("travel status unknown", extra={"data": {"travel_no": key[1], "reason": reason}})
            else:
                out["jobs"] += await _apply(conn, key, group, provider, st, threshold)
                out["fetched"] += 1
    async with pool.acquire() as conn:
        out["ticks"] = await conn.fetchval(TICK_SQL, int(cfg.get("trip_end_grace_min", 60)))
    STATE["last_monitor_run"] = now.isoformat()
    log.info("monitor cycle", extra={"data": out})
    return out
