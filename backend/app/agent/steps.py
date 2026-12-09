"""Agent steps. Each mutates TripState and returns a one-line human summary; only apply_changes/notify write."""

from dataclasses import dataclass
from datetime import datetime, timedelta
from uuid import UUID

import asyncpg

from app.agent.state import Member, Message, Regroup, TripState
from app.api.search import TRIPS_SQL, to_candidate
from app.clients.routes_api import RoutesClient
from app.services import matcher
from app.services.estimator import estimate_route
from app.services.fares import fare_for, per_head
from app.services.scheduler_math import Buffers, MemberTimes, _from_hub_bad, deadline, ready_time, schedule
from app.templates.messages import ist_hhmm

ACTIVE = ("open", "full", "confirmed")


@dataclass
class Ctx:
    conn: asyncpg.Connection
    cfg: dict
    b: Buffers
    routes: RoutesClient


TRIP_SQL = """
select id, host_id, route_key, direction, date, status, origin_lat, origin_lng, dest_lat, dest_lng, window_start,
       window_end, vehicle, leave_at, est_distance_m, est_duration_s
from public.trips where id = $1 for update
"""
MEMBERS_SQL = """
select m.id, m.user_id, m.role, m.seats, m.bags, m.travel_type, m.travel_no, m.scheduled_time, m.latest_delay_min,
       m.travel_status, m.window_start, m.window_end, p.full_name, p.gender, p.gender_pref
from public.trip_members m join public.profiles p on p.id = m.user_id
where m.trip_id = $1 and m.status = 'approved' order by m.created_at
"""
UPSERT_MEMBER = """
insert into public.trip_members (trip_id, user_id, role, status, seats, bags, travel_type, travel_no, travel_date,
  scheduled_time, latest_delay_min, travel_status, window_start, window_end)
select t.id, m.user_id, 'member', $3, m.seats, m.bags, m.travel_type, m.travel_no, m.travel_date,
  m.scheduled_time, m.latest_delay_min, m.travel_status, t.window_start, t.window_end
from public.trip_members m join public.trips t on t.id = $1 where m.id = $2
on conflict (trip_id, user_id) do update set role = 'member', status = excluded.status, seats = excluded.seats,
  bags = excluded.bags, travel_type = excluded.travel_type, travel_no = excluded.travel_no,
  travel_date = excluded.travel_date, scheduled_time = excluded.scheduled_time,
  latest_delay_min = excluded.latest_delay_min, travel_status = excluded.travel_status,
  window_start = excluded.window_start, window_end = excluded.window_end
"""


def _times(m: Member) -> MemberTimes:
    return MemberTimes(m.id, m.travel_type, m.scheduled_time, m.delay_min, m.window_start, m.window_end)


def _fits(direction: str, mt: MemberTimes, t: datetime, duration_s: int, b: Buffers) -> bool:
    if direction == "to_hub":
        return mt.window_start <= t <= mt.window_end and t + timedelta(seconds=duration_s) <= deadline(mt, b)
    return ready_time(mt, b) <= t and not _from_hub_bad([mt], t, b)


def member_reason(m: Member) -> str:
    kind = "Flight" if m.travel_type == "flight" else "Train"
    if m.travel_type == "none":
        return "Your times no longer fit"
    if m.travel_status == "cancelled":
        return f"{kind} {m.travel_no} cancelled"
    return f"{kind} {m.travel_no} delayed {m.delay_min} min" if m.delay_min > 0 else f"{kind} {m.travel_no} back on time"


def trigger_reason(s: TripState) -> str:
    if s.trigger == "travel_status_changed" and (m := s.member(s.payload.get("member_id"))):
        return member_reason(m)
    return {"member_changed": "Your group changed", "join_requested": "Someone joined"}.get(s.trigger, "Plans changed")


def _kind(s: TripState) -> str:
    return "departure" if s.trip["direction"] == "to_hub" else "pickup"


async def load_state(ctx: Ctx, s: TripState) -> str:
    t = await ctx.conn.fetchrow(TRIP_SQL, UUID(s.trip_id))
    if t is None:
        s.done = True
        return "trip not found"
    s.trip = dict(t)
    if t["status"] not in ACTIVE:
        s.done = True
        return f"trip is {t['status']}; nothing to do"
    s.members = [
        Member(id=str(r["id"]), user_id=str(r["user_id"]), role=r["role"], name=(r["full_name"] or "Someone").split(" ")[0],
               gender=r["gender"], gender_pref=r["gender_pref"], seats=r["seats"], bags=r["bags"],
               travel_type=r["travel_type"], travel_no=r["travel_no"], scheduled_time=r["scheduled_time"],
               delay_min=r["latest_delay_min"], travel_status=r["travel_status"], window_start=r["window_start"],
               window_end=r["window_end"])
        for r in await ctx.conn.fetch(MEMBERS_SQL, t["id"])
    ]  # fmt: skip
    nos = sorted({m.travel_no for m in s.members if m.travel_no})
    if nos:
        ev = await ctx.conn.fetch(
            "select distinct on (travel_no) travel_no, provider, delay_min, status_text, fetched_at from public.status_events "
            "where travel_no = any($1::text[]) order by travel_no, fetched_at desc",
            nos,
        )
        s.latest_statuses = {e["travel_no"]: dict(e) for e in ev}
    s.current_schedule, s.duration_s, s.distance_m = t["leave_at"], t["est_duration_s"], t["est_distance_m"]
    return f"loaded {t['direction']} trip, {len(s.members)} approved, {_kind(s)} {ist_hhmm(t['leave_at']) or 'unset'}"


async def refresh_estimates(ctx: Ctx, s: TripState) -> str:
    if s.duration_s and s.distance_m:
        return "using stored route estimate"
    t = s.trip
    oc, _, dc = t["route_key"].partition("->")
    r = await estimate_route(
        ctx.routes, t["origin_lat"], t["origin_lng"], t["dest_lat"], t["dest_lng"], oc, dc, t["leave_at"] or t["window_start"]
    )
    s.duration_s, s.distance_m = r.duration_s, r.distance_m
    s.trip["route_polyline"] = r.polyline
    s.actions_taken.append("estimate_route")
    return f"route {r.distance_m / 1000:.0f} km, {r.duration_s // 60} min{' (approx)' if r.approximate else ''}"


async def recompute_schedule(ctx: Ctx, s: TripState) -> str:
    direction, dur = s.trip["direction"], s.duration_s or 0
    usable = [m for m in s.members if m.travel_status != "cancelled"]
    cancelled = [m.id for m in s.members if m.travel_status == "cancelled"]
    sch = schedule(direction, [_times(m) for m in usable], dur, ctx.b)
    time, bad = sch.time, list(sch.infeasible_members)
    host = s.host
    if host and (host.id in bad or host.id in cancelled):
        # The trip follows its host: pin the host's own time, drop whoever can't make that.
        time = schedule(direction, [_times(host)], dur, ctx.b).time
        bad = [m.id for m in usable if m.id != host.id and not _fits(direction, _times(m), time, dur, ctx.b)]
    s.proposed_schedule = time or s.current_schedule
    s.infeasible_members = bad + [c for c in cancelled if not host or c != host.id]
    return f"{_kind(s)} {ist_hhmm(s.current_schedule) or 'unset'} → {ist_hhmm(s.proposed_schedule)}"


async def check_feasibility(ctx: Ctx, s: TripState) -> str:
    if not s.infeasible_members:
        return f"all {len(s.members)} members fit"
    return "can't make it: " + ", ".join(s.member(i).name for i in s.infeasible_members)


async def try_reschedule(ctx: Ctx, s: TripState) -> str:
    s.actions_taken.append("reschedule_subset")
    return f"keeping {len(s.staying)} members at {ist_hhmm(s.proposed_schedule)}"


async def rematch_members(ctx: Ctx, s: TripState) -> str:
    t, host = s.trip, s.host
    oc, _, dc = t["route_key"].partition("->")
    claimed: dict[str, tuple[int, int]] = {}
    out = []
    for mid in s.infeasible_members:
        m = s.member(mid)
        if host and mid == host.id:
            continue
        mt = _times(m)
        want = (
            ready_time(mt, ctx.b)
            if t["direction"] == "from_hub"
            else deadline(mt, ctx.b) - timedelta(seconds=s.duration_s or 0, minutes=ctx.b.slack_min)
        )
        q = matcher.SearchQuery(t["origin_lat"], t["origin_lng"], oc, dc, t["date"], want, 60, m.seats, m.bags,
                                matcher.Person(m.gender, m.gender_pref))  # fmt: skip
        cands = []
        for r in await ctx.conn.fetch(TRIPS_SQL, t["date"], dc, UUID(m.user_id)):
            if str(r["id"]) == s.trip_id:
                continue
            c = to_candidate(r)
            seats, bags = claimed.get(c.trip_id, (0, 0))
            c.seats_used, c.bags_used = c.seats_used + seats, c.bags_used + bags
            cands.append(c)
        ranked = matcher.match(q, cands, int(ctx.cfg.get("origin_radius_m", 2000)))
        own = m.travel_type != "none" and (m.delay_min > 0 or m.travel_status == "cancelled")
        g = Regroup(member_id=mid, user_id=m.user_id, reason=member_reason(m) if own else trigger_reason(s))
        if ranked:
            c = ranked[0][1]
            g.target_trip_id, g.target_host_id = c.trip_id, str(c.extra["host_id"])
            g.target_route, g.target_time, g.auto = (
                c.extra["route_key"].replace("->", " → "),
                c.anchor_time,
                c.extra["auto_approve"],
            )
            seats, bags = claimed.get(c.trip_id, (0, 0))
            claimed[c.trip_id] = (seats + m.seats, bags + m.bags)
        s.regroups.append(g)
        out.append(f"{m.name} → {'trip ' + g.target_trip_id[:8] if g.target_trip_id else 'no match, suggest hosting'}")
    return "; ".join(out)


async def recompute_fares(ctx: Ctx, s: TripState) -> str:
    t = s.trip
    dist = s.distance_m or round(matcher.haversine_m(t["origin_lat"], t["origin_lng"], t["dest_lat"], t["dest_lng"]) * 1.3)
    fr = await fare_for(ctx.conn, t["route_key"], t["vehicle"], s.proposed_schedule or t["window_start"], dist, ctx.cfg)
    heads = sum(m.seats for m in s.staying) or 1
    lo, hi = per_head(fr, heads)
    s.fare = {
        "low": fr.low,
        "high": fr.high,
        "basis": fr.basis,
        "n": fr.n,
        "heads": heads,
        "per_head_low": lo,
        "per_head_high": hi,
    }
    return f"fare ₹{fr.low}–{fr.high} ({fr.basis}), ₹{lo}–{hi} each for {heads}"


def _msg(s: TripState, users: list[str], type_: str, params: dict, key: str, trip_id: str | None = None) -> None:
    if users:
        s.messages_to_send.append(Message(user_ids=users, trip_id=trip_id or s.trip_id, type=type_, params=params, key=key))


async def compose_messages(ctx: Ctx, s: TripState) -> str:
    p, kind, host = s.payload, _kind(s), s.host
    cur, new = s.current_schedule, s.proposed_schedule
    if cur and new and abs((new - cur).total_seconds()) >= 60:
        _msg(s, [m.user_id for m in s.staying], "schedule_change",
             {"reason": trigger_reason(s), "old": ist_hhmm(cur), "new": ist_hhmm(new), "kind": kind},
             f"{s.trip_id}:{new.isoformat()}")  # fmt: skip
    elif s.trigger == "travel_status_changed" and (m := s.member(p.get("member_id"))) and m.id not in s.infeasible_members:
        _msg(s, [m.user_id], "delay", {"travel_no": m.travel_no, "delay_min": m.delay_min}, f"{m.id}:{m.travel_no}:{m.delay_min}")
    for g in s.regroups:
        name = s.member(g.member_id).name
        if g.target_trip_id:
            moved = {"variant": "moved", "reason": g.reason, "route": g.target_route, "new": ist_hhmm(g.target_time)}
            _msg(s, [g.user_id], "regroup", moved, f"{g.member_id}:moved:{g.target_trip_id}")
            _msg(s, [g.target_host_id], "join_request", {"regroup": True, "requester_id": g.user_id, "auto_approved": g.auto},
                 f"{g.member_id}:regroup:{g.target_trip_id}", g.target_trip_id)  # fmt: skip
            outcome = "We've found them another trip."
        else:
            _msg(s, [g.user_id], "regroup", {"variant": "no_match", "reason": g.reason}, f"{g.member_id}:no_match")
            outcome = "We've suggested they host their own trip."
        if host:
            _msg(s, [host.user_id], "regroup", {"variant": "host", "name": name, "time": ist_hhmm(cur or new), "kind": kind,
                                                 "reason": g.reason, "outcome": outcome}, f"{g.member_id}:host")  # fmt: skip
    if s.trigger == "member_changed" and p.get("old_status") == "approved" and p.get("new_status") in ("left", "removed"):
        left_uid = await ctx.conn.fetchval("select user_id from public.trip_members where id = $1", UUID(p["member_id"]))
        _msg(s, [m.user_id for m in s.staying if m.role != "host"], "member_left",
             {"left_user_id": str(left_uid), "per_head_low": s.fare["per_head_low"], "per_head_high": s.fare["per_head_high"]},
             f"{p['member_id']}:fare")  # fmt: skip
    return (
        f"{len(s.messages_to_send)} messages: " + ", ".join(m.type for m in s.messages_to_send)
        if s.messages_to_send
        else "no messages"
    )


async def close_trip(ctx: Ctx, s: TripState) -> str:
    others = [m for m in s.members if m.role != "host"]
    s.new_status = "awaiting_settlement" if others else "completed"
    if others and s.host:
        _msg(s, [s.host.user_id], "settle_up", {"variant": "tick"}, f"{s.trip_id}:tick")
    return f"trip ended → {s.new_status}"


async def apply_changes(ctx: Ctx, s: TripState) -> str:
    c, tid, f = ctx.conn, UUID(s.trip_id), s.fare or {}
    if s.new_status:
        await c.execute("update public.trips set status = $2 where id = $1", tid, s.new_status)
    else:
        await c.execute(
            "update public.trips set leave_at = coalesce($2, leave_at), est_distance_m = coalesce($3, est_distance_m), "
            "est_duration_s = coalesce($4, est_duration_s), route_polyline = coalesce($5, route_polyline), "
            "fare_low = coalesce($6, fare_low), fare_high = coalesce($7, fare_high), fare_basis = coalesce($8, fare_basis), "
            "fare_n = coalesce($9, fare_n) where id = $1",
            tid, s.proposed_schedule, s.distance_m, s.duration_s, s.trip.get("route_polyline"),
            f.get("low"), f.get("high"), f.get("basis"), f.get("n"),
        )  # fmt: skip
    for g in s.regroups:
        await c.execute(
            "update public.trip_members set status = 'needs_regroup' where id = $1 and status = 'approved'", UUID(g.member_id)
        )
        if g.target_trip_id:
            target = UUID(g.target_trip_id)
            await c.execute("select 1 from public.trips where id = $1 for update", target)
            await c.execute(UPSERT_MEMBER, target, UUID(g.member_id), "approved" if g.auto else "pending")
            if g.auto:
                await c.execute("select private.refresh_fill($1)", target)
    if s.regroups:
        await c.execute("select private.refresh_fill($1)", tid)
    s.actions_taken.append("apply")
    return (
        f"saved {_kind(s)} {ist_hhmm(s.proposed_schedule)}, {len(s.regroups)} regroups"
        if not s.new_status
        else f"status → {s.new_status}"
    )


async def notify(ctx: Ctx, s: TripState) -> str:
    for m in s.messages_to_send:
        await ctx.conn.execute(
            "select private.notify($1::uuid[], $2, $3, $4, $5)",
            [UUID(u) for u in m.user_ids],
            UUID(m.trip_id),
            m.type,
            m.params,
            m.key,
        )
    return f"queued {len(s.messages_to_send)} notifications"


async def log_and_persist(ctx: Ctx, s: TripState) -> str:
    if s.event and not s.replay:
        s.processed = [*s.processed, s.event][-50:]
    if s.replay:
        return f"{s.event} already handled; skipped"
    return f"run done: {', '.join(s.actions_taken) or 'no changes'}"


STEPS = {f.__name__: f for f in (load_state, refresh_estimates, recompute_schedule, check_feasibility, try_reschedule,
                                 rematch_members, recompute_fares, compose_messages, close_trip, apply_changes, notify,
                                 log_and_persist)}  # fmt: skip
