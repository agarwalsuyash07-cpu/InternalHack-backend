from datetime import date, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import AwareDatetime, BaseModel, Field

from app.api.geo import Loc, resolve
from app.auth import User
from app.db import get_config, get_pool
from app.ratelimit import rate_limited
from app.services import matcher
from app.services.fares import FareRange, fare_for, per_head

router = APIRouter(tags=["trips"])

TRIPS_SQL = """
select t.id, t.date, t.status, t.origin_lat, t.origin_lng, t.dest_lat, t.dest_lng, t.route_key, t.window_start, t.window_end,
       t.leave_at, t.vehicle, t.seats_total, t.bags_total, t.gender_pref, t.fare_low, t.fare_high, t.fare_basis, t.fare_n,
       t.est_distance_m, t.auto_approve,
       split_part(t.route_key, '->', 1) as oc, split_part(t.route_key, '->', 2) as dc,
       hp.id as host_id, hp.full_name as host_name, hp.avatar_url as host_avatar, hp.gender as host_gender,
       hp.gender_pref as host_pref,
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
                    host=HostOut(id=r["host_id"], full_name=r["host_name"], avatar_url=r["host_avatar"]),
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
