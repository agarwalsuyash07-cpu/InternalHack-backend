"""Trip matching: pure, deterministic. Single source of matching logic for /search and agent regrouping."""

import math
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta


def haversine_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * 6371000 * math.asin(math.sqrt(a))


@dataclass(frozen=True)
class Person:
    gender: str  # male|female|other|undisclosed
    gender_pref: str = "any"  # any|same


@dataclass(frozen=True)
class SearchQuery:
    origin_lat: float
    origin_lng: float
    origin_cluster: str | None
    dest_cluster: str
    date: date
    time: datetime
    flex_minutes: int
    seats: int
    bags: int
    requester: Person


@dataclass
class TripCandidate:
    trip_id: str
    date: date
    status: str
    origin_lat: float
    origin_lng: float
    origin_cluster: str
    dest_cluster: str
    window_start: datetime
    window_end: datetime
    leave_at: datetime | None
    seats_total: int
    bags_total: int
    seats_used: int
    bags_used: int
    gender_pref: str
    host: Person
    members: list[Person] = field(default_factory=list)  # approved members incl. host
    extra: dict = field(default_factory=dict)

    @property
    def seats_left(self) -> int:
        return self.seats_total - self.seats_used

    @property
    def bags_left(self) -> int:
        return self.bags_total - self.bags_used

    @property
    def anchor_time(self) -> datetime:
        return self.leave_at or self.window_start + (self.window_end - self.window_start) / 2


def gender_compatible(user: Person, trip_pref: str, host: Person, members: list[Person]) -> bool:
    """Mirrors SQL private.gender_compatible: trip's rule, requester's rule, and every member's rule."""
    disclosed = user.gender != "undisclosed"
    if trip_pref == "same" and not (disclosed and user.gender == host.gender):
        return False
    if user.gender_pref == "same" and not (disclosed and all(m.gender == user.gender for m in members)):
        return False
    return not any(m.gender_pref == "same" and m.gender != user.gender for m in members)


def is_candidate(q: SearchQuery, t: TripCandidate, origin_radius_m: int = 2000) -> bool:
    if t.status != "open" or t.date != q.date or t.dest_cluster != q.dest_cluster:
        return False
    near = haversine_m(q.origin_lat, q.origin_lng, t.origin_lat, t.origin_lng) <= origin_radius_m
    if not (near or (q.origin_cluster is not None and q.origin_cluster == t.origin_cluster)):
        return False
    flex = timedelta(minutes=q.flex_minutes)
    if not (q.time - flex < t.window_end and q.time + flex > t.window_start):
        return False
    if t.seats_left < q.seats or t.bags_left < q.bags:
        return False
    return gender_compatible(q.requester, t.gender_pref, t.host, t.members)


def score(q: SearchQuery, t: TripCandidate) -> float:
    """Lower is better: minutes off the trip's leave time + 0.5 per 100 m of origin distance."""
    minutes = abs((q.time - t.anchor_time).total_seconds()) / 60
    return round(minutes + 0.5 * haversine_m(q.origin_lat, q.origin_lng, t.origin_lat, t.origin_lng) / 100, 2)


def match(
    q: SearchQuery, trips: list[TripCandidate], origin_radius_m: int = 2000, limit: int = 20
) -> list[tuple[float, TripCandidate]]:
    ranked = [(score(q, t), t) for t in trips if is_candidate(q, t, origin_radius_m)]
    ranked.sort(key=lambda st: (st[0], st[1].trip_id))
    return ranked[:limit]
