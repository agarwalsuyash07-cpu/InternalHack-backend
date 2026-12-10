from datetime import date, datetime
from uuid import UUID

import asyncpg
from fastapi import APIRouter, Depends, HTTPException
from pydantic import AwareDatetime, BaseModel, Field

from app.api.geo import Loc, resolve
from app.auth import User
from app.db import get_config, get_pool
from app.ratelimit import rate_limited
from app.services import matcher
from app.services.fares import FareRange, fare_for, per_head
from app.templates.messages import IST, ist_hhmm

router = APIRouter(tags=["trips"])

TRIPS_SQL = """
select t.id, t.date, t.status, t.origin_lat, t.origin_lng, t.dest_lat, t.dest_lng, t.route_key, t.window_start, t.window_end,
       t.leave_at, t.vehicle, t.seats_total, t.bags_total, t.gender_pref, t.fare_low, t.fare_high, t.fare_basis, t.fare_n,
       t.est_distance_m, t.auto_approve,
       split_part(t.route_key, '->', 1) as oc, split_part(t.route_key, '->', 2) as dc,
       hp.id as host_id, hp.full_name as host_name, hp.avatar_url as host_avatar, hp.gender as host_gender,
       hp.gender_pref as host_pref, hp.hide_profile and not private.knows($3, hp.id) as host_hidden,
       coalesce(sum(m.seats) filter (where m.status = 'approved'), 0)::int as seats_used,
       coalesce(sum(m.bags) filter (where m.status = 'approved'), 0)::int as bags_used,
       coalesce(jsonb_agg(jsonb_build_object('g', mp.gender, 'p', mp.gender_pref)) filter (where m.status = 'approved'),
                '[]'::jsonb) as members
from public.trips t
join public.profiles hp on hp.id = t.host_id
left join public.trip_members m on m.trip_id = t.id
left join public.profiles mp on mp.id = m.user_id
where t.status = 'open' and t.date = $1 and split_part(t.route_key, '->', 2) = $2
  and not exists (select 1 from public.trip_members x where x.trip_id = t.id and x.user_id = $3
                  and x.status in ('pending', 'approved', 'needs_regroup'))
group by t.id, hp.id
"""


# Watchers on that day and destination who don't already have a seat on a trip there.
WATCHES_SQL = """
select w.*, p.gender, p.gender_pref
from public.route_watches w join public.profiles p on p.id = w.user_id
where w.date = $1 and w.dest_cluster = $2
  and not exists (select 1 from public.trip_members m join public.trips t on t.id = m.trip_id
                  where m.user_id = w.user_id and m.status in ('pending', 'approved', 'needs_regroup')
                    and t.status in ('open', 'full', 'confirmed') and t.date = w.date
                    and split_part(t.route_key, '->', 2) = w.dest_cluster)
"""
NO_USER = UUID(int=0)  # TRIPS_SQL hides trips this user is on; nobody, so the new trip stays visible
MAX_WATCHES = 10


class SearchIn(BaseModel):
    origin: Loc
    destination: Loc
    date: date
    time: AwareDatetime
    flex_minutes: int = Field(60, ge=0, le=360)
    seats: int = Field(1, ge=1, le=6)
    bags: int = Field(0, ge=0, le=6)


class HostOut(BaseModel):
    id: UUID
    full_name: str
    avatar_url: str | None


class TripOut(BaseModel):
    trip_id: UUID
    route_key: str
    leave_at: datetime | None
    window_start: datetime
    window_end: datetime
    vehicle: str
    seats_left: int
    bags_left: int
    gender_pref: str
    member_genders: list[str]
    host: HostOut
    fare_low: int
    fare_high: int
    per_head_low: int
    per_head_high: int
    fare_basis: str
    fare_n: int
    score: float
    origin_distance_m: int


class SearchOut(BaseModel):
    results: list[TripOut]


def to_candidate(r) -> matcher.TripCandidate:
    members = [matcher.Person(m["g"], m["p"]) for m in r["members"]]
    return matcher.TripCandidate(
        trip_id=str(r["id"]),
        date=r["date"],
        status=r["status"],
        origin_lat=r["origin_lat"],
        origin_lng=r["origin_lng"],
        origin_cluster=r["oc"],
        dest_cluster=r["dc"],
        window_start=r["window_start"],
        window_end=r["window_end"],
        leave_at=r["leave_at"],
        seats_total=r["seats_total"],
        bags_total=r["bags_total"],
        seats_used=r["seats_used"],
        bags_used=r["bags_used"],
        gender_pref=r["gender_pref"],
        host=matcher.Person(r["host_gender"], r["host_pref"]),
        members=members,
        extra=dict(r),
    )


@router.post("/search", response_model=SearchOut)
async def search(body: SearchIn, user: User = Depends(rate_limited("search", 60))) -> SearchOut:
    async with get_pool().acquire() as conn:
        cfg = await get_config(conn)
        o = await resolve(conn, body.origin, "origin")
        d = await resolve(conn, body.destination, "destination")
        if d.cluster is None:
            raise HTTPException(422, "destination: not near a supported place")
        me = await conn.fetchrow("select gender, gender_pref from public.profiles where id = $1", UUID(user.id))
        if me is None:
            raise HTTPException(403, "profile missing")
        q = matcher.SearchQuery(
            origin_lat=o.lat,
            origin_lng=o.lng,
            origin_cluster=o.cluster,
            dest_cluster=d.cluster,
            date=body.date,
            time=body.time,
            flex_minutes=body.flex_minutes,
            seats=body.seats,
            bags=body.bags,
            requester=matcher.Person(me["gender"], me["gender_pref"]),
        )
        rows = await conn.fetch(TRIPS_SQL, body.date, d.cluster, UUID(user.id))
        ranked = matcher.match(q, [to_candidate(r) for r in rows], int(cfg.get("origin_radius_m", 2000)))
        out = []
        for score, t in ranked:
            r = t.extra
            if r["fare_low"] is not None:
                fr = FareRange(r["fare_low"], r["fare_high"], r["fare_basis"], r["fare_n"] or 0)
            else:
                dist = r["est_distance_m"] or round(
                    matcher.haversine_m(r["origin_lat"], r["origin_lng"], r["dest_lat"], r["dest_lng"]) * 1.3
                )
                fr = await fare_for(conn, r["route_key"], r["vehicle"], t.anchor_time, dist, cfg)
            ph = per_head(fr, t.seats_used + body.seats)
            out.append(
                TripOut(
                    trip_id=r["id"],
                    route_key=r["route_key"],
                    leave_at=r["leave_at"],
                    window_start=r["window_start"],
                    window_end=r["window_end"],
                    vehicle=r["vehicle"],
                    seats_left=t.seats_left,
                    bags_left=t.bags_left,
                    gender_pref=r["gender_pref"],
                    member_genders=[m.gender for m in t.members],
                    host=HostOut(
                        id=r["host_id"],
                        full_name="VIT student" if r["host_hidden"] else r["host_name"],
                        avatar_url=None if r["host_hidden"] else r["host_avatar"],
                    ),
                    fare_low=fr.low,
                    fare_high=fr.high,
                    per_head_low=ph[0],
                    per_head_high=ph[1],
                    fare_basis=fr.basis,
                    fare_n=fr.n,
                    score=score,
                    origin_distance_m=round(matcher.haversine_m(o.lat, o.lng, r["origin_lat"], r["origin_lng"])),
                )
            )
    return SearchOut(results=out)


class WatchOut(BaseModel):
    watch_id: UUID


@router.post("/watches", response_model=WatchOut)
async def create_watch(body: SearchIn, user: User = Depends(rate_limited("watch", 20))) -> WatchOut:
    """Save a search; the user gets a route_match alert for each new trip it would show."""
    uid = UUID(user.id)
    today = datetime.now(IST).date()
    if body.date < today:
        raise HTTPException(422, "date: in the past")
    async with get_pool().acquire() as conn:
        o = await resolve(conn, body.origin, "origin")
        d = await resolve(conn, body.destination, "destination")
        if d.cluster is None:
            raise HTTPException(422, "destination: not near a supported place")
        if not await conn.fetchval("select exists (select 1 from public.profiles where id = $1)", uid):
            raise HTTPException(403, "profile missing")
        n = await conn.fetchval("select count(*) from public.route_watches where user_id = $1 and date >= $2", uid, today)
        if n >= MAX_WATCHES:
            raise HTTPException(409, f"at most {MAX_WATCHES} active watches; stop one first")
        wid = await conn.fetchval(
            """insert into public.route_watches (user_id, origin_lat, origin_lng, origin_cluster, dest_cluster, date,
                   time, flex_minutes, seats, bags) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id""",
            uid, o.lat, o.lng, o.cluster, d.cluster, body.date, body.time, body.flex_minutes, body.seats, body.bags,
        )  # fmt: skip
    return WatchOut(watch_id=wid)


async def notify_watchers(conn: asyncpg.Connection, trip_id: UUID) -> int:
    """route_match alert to every watcher the new trip would show up for in /search. Returns how many."""
    t = await conn.fetchrow(
        "select date, split_part(route_key, '->', 2) as dc from public.trips where id = $1 and status = 'open'", trip_id
    )
    if t is None:
        return 0
    watches = await conn.fetch(WATCHES_SQL, t["date"], t["dc"])
    row = next((r for r in await conn.fetch(TRIPS_SQL, t["date"], t["dc"], NO_USER) if r["id"] == trip_id), None)
    if not watches or row is None:
        return 0
    cand = to_candidate(row)
    radius = int((await get_config(conn)).get("origin_radius_m", 2000))
    users = sorted(
        {
            w["user_id"]
            for w in watches
            if matcher.is_candidate(
                matcher.SearchQuery(
                    origin_lat=w["origin_lat"],
                    origin_lng=w["origin_lng"],
                    origin_cluster=w["origin_cluster"],
                    dest_cluster=w["dest_cluster"],
                    date=w["date"],
                    time=w["time"],
                    flex_minutes=w["flex_minutes"],
                    seats=w["seats"],
                    bags=w["bags"],
                    requester=matcher.Person(w["gender"], w["gender_pref"]),
                ),
                cand,
                radius,
            )
        }
    )
    if users:
        await conn.execute(
            "select private.notify($1::uuid[], $2, 'route_match', $3, $4)",
            users, trip_id, {"time": ist_hhmm(cand.anchor_time)}, str(trip_id),
        )  # fmt: skip
    return len(users)
