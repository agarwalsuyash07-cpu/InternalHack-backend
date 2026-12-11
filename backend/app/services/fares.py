"""Fair-fare engine: bucketed paid fares -> route fares -> tariffs -> distance. Used by /estimate, /search and the agent."""

import math
from dataclasses import dataclass, replace
from datetime import datetime, timedelta, timezone

import asyncpg

IST = timezone(timedelta(hours=5, minutes=30), "IST")


@dataclass(frozen=True)
class FareRange:
    low: int
    high: int
    basis: str  # paid_fares|tariff|distance
    n: int


def daypart(ts: datetime) -> str:
    """Mirrors SQL private.daypart."""
    h = ts.astimezone(IST).hour
    return "morning" if 5 <= h < 12 else "afternoon" if 12 <= h < 17 else "evening" if 17 <= h < 21 else "night"


def daytype(ts: datetime, vacation_peak_dates: list[str] | None = None) -> str:
    """Mirrors SQL private.daytype."""
    d = ts.astimezone(IST).date()
    if d.isoformat() in set(vacation_peak_dates or []):
        return "vacation_peak"
    return "weekend" if d.isoweekday() in (6, 7) else "weekday"


def percentile(values: list[int], p: float) -> float:
    """Linear interpolation between closest ranks (same as numpy default)."""
    s = sorted(values)
    k = (len(s) - 1) * p
    lo, hi = math.floor(k), math.ceil(k)
    return s[lo] + (s[hi] - s[lo]) * (k - lo)


def ceil10(x: float) -> int:
    return int(math.ceil(x / 10) * 10)


def tariff_price(t: dict, km: float) -> float | None:
    if t.get("package_price"):
        extra = max(0.0, km - (t.get("included_km") or km)) * (t.get("per_km") or 0)
        return t["package_price"] + extra
    if t.get("base_fare") is not None and t.get("per_km") is not None:
        return t["base_fare"] + t["per_km"] * km
    return None


def fare_range(
    bucket: list[int], route_vehicle: list[int], tariffs: list[dict], distance_m: int, vehicle: str, cfg: dict
) -> FareRange:
    min_n = int(cfg.get("min_bucket_fares", 5))
    for sample in (bucket, route_vehicle):
        if len(sample) >= min_n:
            return FareRange(round(percentile(sample, 0.25)), round(percentile(sample, 0.75)), "paid_fares", len(sample))
    lo_mult, hi_mult = cfg.get("tariff_markup", [1.0, 1.15])
    km = distance_m / 1000
    prices = [p for t in tariffs if (p := tariff_price(t, km)) is not None]
    if prices:
        return FareRange(round(min(prices) * lo_mult), round(max(prices) * hi_mult), "tariff", len(prices))
    per_km = cfg.get("default_per_km", {}).get(vehicle, 16)
    base = km * per_km
    return FareRange(round(base * lo_mult), round(base * hi_mult), "distance", 0)


def night_auto_rate(r: FareRange, vehicle: str, at: datetime) -> FareRange:
    """Tamil Nadu auto fares are 1.5x from 10 pm to 5 am. Paid fares already include it."""
    if vehicle != "auto" or r.basis == "paid_fares" or 5 <= at.astimezone(IST).hour < 22:
        return r
    return replace(r, low=round(r.low * 1.5), high=round(r.high * 1.5))


def per_head(r: FareRange, heads: int) -> tuple[int, int]:
    heads = max(1, heads)
    return ceil10(r.low / heads), ceil10(r.high / heads)


async def fare_for(conn: asyncpg.Connection, route_key: str, vehicle: str, at: datetime, distance_m: int, cfg: dict) -> FareRange:
    dp, dt = daypart(at), daytype(at, cfg.get("vacation_peak_dates"))
    rows = await conn.fetch(
        "select amount, daypart, daytype from public.fare_reports where route_key = $1 and vehicle = $2", route_key, vehicle
    )
    bucket = [r["amount"] for r in rows if r["daypart"] == dp and r["daytype"] == dt]
    tariffs = [
        dict(r)
        for r in await conn.fetch(
            "select base_fare, per_km, package_price, included_km from public.tariffs where route_key = $1 and vehicle = $2",
            route_key,
            vehicle,
        )
    ]
    return night_auto_rate(fare_range(bucket, [r["amount"] for r in rows], tariffs, distance_m, vehicle, cfg), vehicle, at)


async def recompute_trip_fare(conn: asyncpg.Connection, trip_id, cfg: dict) -> FareRange | None:
    t = await conn.fetchrow(
        "select route_key, vehicle, coalesce(leave_at, window_start) as at, est_distance_m, origin_lat, origin_lng, "
        "dest_lat, dest_lng from public.trips where id = $1",
        trip_id,
    )
    if t is None:
        return None
    from app.services.matcher import haversine_m

    dist = t["est_distance_m"] or round(haversine_m(t["origin_lat"], t["origin_lng"], t["dest_lat"], t["dest_lng"]) * 1.3)
    r = await fare_for(conn, t["route_key"], t["vehicle"], t["at"], dist, cfg)
    await conn.execute(
        "update public.trips set fare_low=$2, fare_high=$3, fare_basis=$4, fare_n=$5 where id=$1",
        trip_id,
        r.low,
        r.high,
        r.basis,
        r.n,
    )
    return r
