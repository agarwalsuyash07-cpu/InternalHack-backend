"""notify / push_receipts jobs: alerts row per user (deduped) + best-effort Expo push to all their devices."""

import asyncio
import logging

import asyncpg

from app.clients.expo_push import get_push_client
from app.clients.llm import TIMEOUT_S, get_llm
from app.config import get_settings
from app.templates.messages import render

log = logging.getLogger("notifier")
NAME_KEYS = ("requester_id", "left_user_id", "payer_id", "other_host_id")
DELAY_TYPES = ("delay", "schedule_change", "regroup", "settle_up", "payment")  # profiles.push_delays; the rest: push_trips

INSERT_ALERTS = """
insert into public.alerts (user_id, trip_id, type, title, body, dedupe_key)
select u, $2::uuid, $3, $4, $5, $3 || ':' || coalesce($2::uuid::text, '-') || ':' || u || ':' || $6
from unnest($1::uuid[]) u
where exists (select 1 from public.profiles p where p.id = u)
on conflict (dedupe_key) do nothing
returning id, user_id
"""


async def _enrich(conn: asyncpg.Connection, trip_id, params: dict) -> dict:
    p = dict(params)
    if trip_id and "route" not in p:
        rk = await conn.fetchval("select route_key from public.trips where id = $1", trip_id)
        p["route"] = (rk or "").replace("->", " → ")
    key = next((k for k in NAME_KEYS if p.get(k)), None)
    if key and "name" not in p:
        r = await conn.fetchrow("select full_name, hide_profile from public.profiles where id = $1::uuid", p[key])
        # A merge partner is still a stranger; the other keys are people on the reader's own trip.
        hidden = r and r["hide_profile"] and key == "other_host_id"
        p["name"] = "VIT student" if hidden else ((r and r["full_name"]) or "Someone").split(" ")[0]
    return p


async def _maybe_rewrite(title: str, body: str) -> str:
    if not get_settings().llm_rewrite:
        return body
    try:
        return await asyncio.wait_for(get_llm().rewrite(title, body), TIMEOUT_S + 1) or body
    except Exception as e:  # noqa: BLE001 - template is always the fallback
        log.warning("llm rewrite fallback", extra={"data": {"error": type(e).__name__}})
        return body


async def _delete_tokens(pool: asyncpg.Pool, tokens: list[str]) -> None:
    if tokens:
        await pool.execute("delete from public.push_tokens where expo_token = any($1::text[])", tokens)
        log.info("push tokens removed", extra={"data": {"count": len(tokens)}})


async def handle_notify(pool: asyncpg.Pool, job: dict) -> None:
    p = job["payload"]
    type_, trip_id, key = p["type"], p.get("trip_id"), str(p.get("event_key") or job["id"])
    async with pool.acquire() as conn:
        params = await _enrich(conn, trip_id, p.get("params") or {})
        title, body = render(type_, params)
        body = await _maybe_rewrite(title, body)
        new = await conn.fetch(INSERT_ALERTS, p.get("user_ids") or [], trip_id, type_, title, body, key)
        if not new:
            return  # every user already has this alert: re-run, no second push
        alert_of = {r["user_id"]: r["id"] for r in new}
        tokens = await conn.fetch(
            "select t.user_id, t.expo_token from public.push_tokens t join public.profiles p on p.id = t.user_id "
            "where t.user_id = any($1::uuid[]) and case when $2 then p.push_delays else p.push_trips end",
            list(alert_of),
            type_ in DELAY_TYPES,
        )
    msgs = [
        {"to": t["expo_token"], "title": title, "body": body, "sound": "default",
         "data": {"trip_id": str(trip_id) if trip_id else None, "type": type_, "alert_id": str(alert_of[t["user_id"]])}}
        for t in tokens
    ]  # fmt: skip
    log.info("alerts created", extra={"data": {"type": type_, "alerts": len(new), "devices": len(msgs)}})
    if not msgs:
        return
    try:
        tickets = await get_push_client().send(msgs)
    except Exception as e:  # noqa: BLE001 - push is best effort; the alert row is the source of truth
        log.warning("push send failed", extra={"data": {"error": type(e).__name__}})
        return
    dead = [
        m["to"] for m, t in zip(msgs, tickets, strict=False) if (t.get("details") or {}).get("error") == "DeviceNotRegistered"
    ]
    await _delete_tokens(pool, dead)
    ok = {t["id"]: m["to"] for m, t in zip(msgs, tickets, strict=False) if t.get("status") == "ok" and t.get("id")}
    if ok:
        await pool.execute(
            "select private.enqueue_job('push_receipts', $1, $2, now() + interval '15 minutes')",
            {"tickets": ok},
            f"push_receipts:{job['id']}",
        )


async def handle_push_receipts(pool: asyncpg.Pool, job: dict) -> None:
    tickets: dict[str, str] = job["payload"].get("tickets") or {}
    receipts = await get_push_client().receipts(list(tickets))
    dead = [
        tickets[i] for i, r in receipts.items() if (r.get("details") or {}).get("error") == "DeviceNotRegistered" and i in tickets
    ]
    errors = sum(1 for r in receipts.values() if r.get("status") == "error")
    await _delete_tokens(pool, dead)
    log.info("push receipts", extra={"data": {"checked": len(receipts), "errors": errors}})
