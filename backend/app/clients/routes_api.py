"""TomTom Routing API calculateRoute (traffic-aware, free 20,000 calls/month) and a deterministic mock. Docs:
https://developer.tomtom.com/routing-api/documentation/routing/calculate-route
"""

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Protocol

import asyncpg
import httpx
from tenacity import retry, retry_if_exception, stop_after_attempt, wait_exponential

from app.config import get_settings
from app.ratelimit import Pace
from app.services.matcher import haversine_m
from app.services.quota import try_consume

URL = "https://api.tomtom.com/routing/1/calculateRoute"
PACE = Pace(5)  # TomTom's default limit for Routing
DAILY_BUDGET = 600  # when app_config.api_budgets has no tomtom entry


class QuotaExceeded(Exception):
    pass


@dataclass(frozen=True)
class RouteResult:
    distance_m: int
    duration_s: int
    polyline: str | None
    approximate: bool


class RoutesClient(Protocol):
    async def compute(
        self, o_lat: float, o_lng: float, d_lat: float, d_lng: float, departure: datetime | None
    ) -> RouteResult: ...


def fallback_route(o_lat: float, o_lng: float, d_lat: float, d_lng: float) -> RouteResult:
    """Haversine x 1.3 road factor at 45 km/h; marked approximate."""
    dist = haversine_m(o_lat, o_lng, d_lat, d_lng) * 1.3
    return RouteResult(round(dist), round(dist / (45_000 / 3600)), None, True)


def retryable(e: BaseException) -> bool:
    return isinstance(e, httpx.TransportError) or (
        isinstance(e, httpx.HTTPStatusError) and (e.response.status_code == 429 or e.response.status_code >= 500)
    )


def encode_polyline(points: list[tuple[float, float]]) -> str:
    """Google encoded-polyline format (precision 5), kept so trips.route_polyline stays app-compatible."""
    out, prev_lat, prev_lng = [], 0, 0
    for lat, lng in points:
        ilat, ilng = round(lat * 1e5), round(lng * 1e5)
        for v in (ilat - prev_lat, ilng - prev_lng):
            v = ~(v << 1) if v < 0 else v << 1
            while v >= 0x20:
                out.append(chr((0x20 | (v & 0x1F)) + 63))
                v >>= 5
            out.append(chr(v + 63))
        prev_lat, prev_lng = ilat, ilng
    return "".join(out)


class TomTomRoutesClient:
    def __init__(self, api_key: str, take: Callable[[], Awaitable[bool]], http: httpx.AsyncClient):
        """take: counts one call against the daily budget; False when it is used up."""
        self.api_key, self.take, self.http = api_key, take, http

    @retry(retry=retry_if_exception(retryable), stop=stop_after_attempt(3), wait=wait_exponential(0.5, max=4), reraise=True)
    async def compute(self, o_lat, o_lng, d_lat, d_lng, departure=None) -> RouteResult:
        params = {"key": self.api_key, "travelMode": "car", "traffic": "true", "routeType": "fastest"}
        # departAt must be in the future; omitted -> "now" (live traffic).
        if departure and departure > datetime.now(UTC):
            params["departAt"] = departure.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
        if not await self.take():
            raise QuotaExceeded
        await PACE.wait()
        r = await self.http.get(f"{URL}/{o_lat},{o_lng}:{d_lat},{d_lng}/json", params=params)
        r.raise_for_status()
        route = r.json()["routes"][0]
        points = [(p["latitude"], p["longitude"]) for leg in route.get("legs", []) for p in leg.get("points", [])]
        return RouteResult(
            int(route["summary"]["lengthInMeters"]),
            int(route["summary"]["travelTimeInSeconds"]),
            encode_polyline(points) if points else None,
            False,
        )


class MockRoutesClient:
    async def compute(self, o_lat, o_lng, d_lat, d_lng, departure=None) -> RouteResult:
        r = fallback_route(o_lat, o_lng, d_lat, d_lng)
        return RouteResult(r.distance_m, r.duration_s, None, False)


_http: httpx.AsyncClient | None = None


def get_routes_client(pool: asyncpg.Pool, cfg: dict) -> RoutesClient:
    """Asking takes a connection from `pool` for the budget, so don't hold one meanwhile."""
    global _http
    s = get_settings()
    if s.routes_provider == "tomtom" and s.tomtom_api_key:
        _http = _http or httpx.AsyncClient(timeout=8)
        budget = int((cfg.get("api_budgets") or {}).get("tomtom", DAILY_BUDGET))
        return TomTomRoutesClient(s.tomtom_api_key, lambda: try_consume(pool, "tomtom", budget), _http)
    return MockRoutesClient()
