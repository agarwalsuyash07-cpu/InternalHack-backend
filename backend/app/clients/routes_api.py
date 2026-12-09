"""Google Routes API computeRoutes (real) and a deterministic mock. Docs:
https://developers.google.com/maps/documentation/routes/compute_route_directions
"""

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Protocol

import httpx
from tenacity import retry, retry_if_exception, stop_after_attempt, wait_exponential

from app.config import get_settings
from app.services.matcher import haversine_m

URL = "https://routes.googleapis.com/directions/v2:computeRoutes"
FIELD_MASK = "routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline"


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


def _retryable(e: BaseException) -> bool:
    return isinstance(e, httpx.TransportError) or (
        isinstance(e, httpx.HTTPStatusError) and (e.response.status_code == 429 or e.response.status_code >= 500)
    )


class GoogleRoutesClient:
    def __init__(self, api_key: str, http: httpx.AsyncClient | None = None):
        self.api_key = api_key
        self.http = http or httpx.AsyncClient(timeout=8)

    @retry(retry=retry_if_exception(_retryable), stop=stop_after_attempt(3), wait=wait_exponential(0.5, max=4), reraise=True)
    async def compute(self, o_lat, o_lng, d_lat, d_lng, departure=None) -> RouteResult:
        body = {
            "origin": {"location": {"latLng": {"latitude": o_lat, "longitude": o_lng}}},
            "destination": {"location": {"latLng": {"latitude": d_lat, "longitude": d_lng}}},
            "travelMode": "DRIVE",
            "routingPreference": "TRAFFIC_AWARE",
            "units": "METRIC",
        }
        # API rejects past departure times for DRIVE; omit -> "now".
        if departure and departure > datetime.now(UTC):
            body["departureTime"] = departure.astimezone(UTC).isoformat().replace("+00:00", "Z")
        r = await self.http.post(URL, json=body, headers={"X-Goog-Api-Key": self.api_key, "X-Goog-FieldMask": FIELD_MASK})
        r.raise_for_status()
        route = r.json()["routes"][0]
        return RouteResult(
            int(route["distanceMeters"]),
            int(float(route["duration"].rstrip("s"))),
            route.get("polyline", {}).get("encodedPolyline"),
            False,
        )


class MockRoutesClient:
    async def compute(self, o_lat, o_lng, d_lat, d_lng, departure=None) -> RouteResult:
        r = fallback_route(o_lat, o_lng, d_lat, d_lng)
        return RouteResult(r.distance_m, r.duration_s, None, False)


def get_routes_client() -> RoutesClient:
    s = get_settings()
    if s.routes_provider == "real" and s.google_maps_key:
        return GoogleRoutesClient(s.google_maps_key)
    return MockRoutesClient()
