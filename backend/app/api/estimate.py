from datetime import date, datetime
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import AwareDatetime, BaseModel, Field

from app.api.geo import Loc, resolve
from app.auth import User
from app.clients.routes_api import get_routes_client
from app.db import get_config, get_pool
from app.ratelimit import rate_limited
from app.services.estimator import estimate_route
from app.services.fares import fare_for, per_head
from app.services.scheduler_math import Buffers, suggest_time

router = APIRouter(tags=["trips"])
HUB_TRAVEL = {"airport": "flight", "station": "train"}


class EstimateIn(BaseModel):
    origin: Loc
    destination: Loc
    date: date
    time: AwareDatetime = Field(description="to_hub: train/flight departure; from_hub: arrival")
    vehicle: Literal["auto", "hatchback", "sedan", "suv", "innova"] = "sedan"
    people: int = Field(1, ge=1, le=7)
    direction: Literal["to_hub", "from_hub"]


class EstimateOut(BaseModel):
    distance_m: int
    duration_s: int
    approximate: bool
    polyline: str | None = Field(description="route line, Google encoded (precision 5); null when approximate")
    leave_at: datetime
    fare_low: int
    fare_high: int
    per_head_low: int
    per_head_high: int
    fare_basis: str
    fare_n: int


@router.post("/estimate", response_model=EstimateOut)
async def estimate(body: EstimateIn, user: User = Depends(rate_limited("estimate", 60, per_day=200))) -> EstimateOut:
    async with get_pool().acquire() as conn:
        cfg = await get_config(conn)
        o = await resolve(conn, body.origin, "origin")
        d = await resolve(conn, body.destination, "destination")
    if not (o.cluster and d.cluster):
        raise HTTPException(422, "origin and destination must be near supported places")
    # No connection is held while the routes API answers: slow replies would use up the pool.
    routes = get_routes_client(get_pool(), cfg)
    route = await estimate_route(routes, o.lat, o.lng, d.lat, d.lng, o.cluster, d.cluster, body.time)
    hub_kind = d.kind if body.direction == "to_hub" else o.kind
    leave_at = suggest_time(
        body.direction, HUB_TRAVEL.get(hub_kind, "none"), body.time, route.duration_s, Buffers.from_config(cfg.get("buffers"))
    )
    async with get_pool().acquire() as conn:
        fr = await fare_for(conn, f"{o.cluster}->{d.cluster}", body.vehicle, leave_at, route.distance_m, cfg)
    lo, hi = per_head(fr, body.people)
    return EstimateOut(
        distance_m=route.distance_m,
        duration_s=route.duration_s,
        approximate=route.approximate,
        polyline=route.polyline,
        leave_at=leave_at,
        fare_low=fr.low,
        fare_high=fr.high,
        per_head_low=lo,
        per_head_high=hi,
        fare_basis=fr.basis,
        fare_n=fr.n,
    )
