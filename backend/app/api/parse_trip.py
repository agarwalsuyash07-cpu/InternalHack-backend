"""POST /parse-trip: free text -> trip draft in create_trip's field names. 422 + partial draft when incomplete."""

import re
from datetime import date, datetime, timedelta, timezone
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from app.auth import User
from app.clients.llm import get_llm
from app.db import get_pool
from app.ratelimit import rate_limited
from app.services.trip_parser import TripExtract, rule_parse

router = APIRouter(tags=["trips"])
IST = timezone(timedelta(hours=5, minutes=30))
REQUIRED = ("origin_place_id", "dest_place_id", "travel_date", "time")


class ParseIn(BaseModel):
    text: str = Field(min_length=3, max_length=500)


class Draft(BaseModel):
    direction: Literal["to_hub", "from_hub"] | None = None
    origin_place_id: UUID | None = None
    origin_label: str | None = None
    dest_place_id: UUID | None = None
    dest_label: str | None = None
    travel_date: date | None = None
    time: str | None = None  # HH:MM IST
    travel_type: Literal["train", "flight", "none"] = "none"
    travel_no: str | None = None
    scheduled_time: datetime | None = None
    seats: int | None = None
    bags: int | None = None
    vehicle: Literal["auto", "hatchback", "sedan", "suv", "innova"] | None = None
    gender_pref: Literal["any", "same"] | None = None


class ParseOut(BaseModel):
    draft: Draft
    missing: list[str]


def build_draft(x: TripExtract, places: list[dict]) -> tuple[Draft, list[str]]:
    """Check the extraction against known places and sane ranges; anything unknown becomes null."""
    by = {p["cluster_key"].upper(): p for p in places} | {p["label"].lower(): p for p in places}
    o = by.get((x.origin or "").upper()) or by.get((x.origin or "").lower())
    d = by.get((x.destination or "").upper()) or by.get((x.destination or "").lower())
    if o and d and o["cluster_key"] == d["cluster_key"]:
        d = None
    hhmm = x.time if x.time and re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", x.time) else None
    no = (x.travel_no or "").strip().upper()[:10] or None
    ttype = x.travel_type if x.travel_type in ("train", "flight") and no else "none"
    dr = Draft(
        direction="to_hub" if o and o["kind"] == "campus" else "from_hub" if d and d["kind"] == "campus" else None,
        origin_place_id=o and o["id"],
        origin_label=o and o["label"],
        dest_place_id=d and d["id"],
        dest_label=d and d["label"],
        travel_date=x.date,
        time=hhmm,
        travel_type=ttype,
        travel_no=no if ttype != "none" else None,
        seats=x.seats if x.seats and 1 <= x.seats <= 6 else None,
        bags=x.bags if x.bags is not None and 0 <= x.bags <= 6 else None,
        vehicle=x.vehicle,
        gender_pref=x.gender_pref,
    )
    if ttype != "none" and x.date and hhmm:
        dr.scheduled_time = datetime.combine(x.date, datetime.strptime(hhmm, "%H:%M").time(), IST)
    missing = [f for f in REQUIRED if getattr(dr, f) is None]
    if dr.direction is None and o and d:
        missing.append("direction")  # neither end is campus
    return dr, missing


@router.post("/parse-trip", response_model=ParseOut, responses={422: {"description": "Partial draft: complete the form"}})
async def parse_trip(body: ParseIn, user: User = Depends(rate_limited("parse_trip", 10))):
    rows = await get_pool().fetch(
        "select distinct on (cluster_key) id, cluster_key, label, kind from public.places order by cluster_key, label"
    )
    places, today = [dict(r) for r in rows], datetime.now(IST).date()
    x = await get_llm().parse_trip(body.text, today, places)
    draft, missing = build_draft(x or rule_parse(body.text, today, places), places)
    if x is None or missing:
        detail = "Couldn't read that; please check the form." if x is None else "Some details are missing."
        return JSONResponse(status_code=422, content={"detail": detail, "draft": jsonable_encoder(draft), "missing": missing})
    return ParseOut(draft=draft, missing=[])
