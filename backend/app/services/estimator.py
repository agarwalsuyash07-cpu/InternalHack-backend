"""Route estimates with a 24h cache per (origin cluster, dest cluster, hour bucket) and a haversine fallback."""

import logging
import time
from datetime import UTC, datetime

from app.clients.routes_api import RouteResult, RoutesClient, fallback_route, retryable

log = logging.getLogger("estimator")
TTL_S = 24 * 3600
COOLDOWN_S = 60
# shortcut: in-process cache, fine for one worker container; move to a table if we scale out.
_cache: dict[tuple[str, str, str], tuple[float, RouteResult]] = {}
_down_until = 0.0


def _bucket(departure: datetime | None) -> str:
    return (departure or datetime.now(UTC)).astimezone(UTC).strftime("%Y-%m-%dT%H")


async def estimate_route(
    client: RoutesClient,
    o_lat: float,
    o_lng: float,
    d_lat: float,
    d_lng: float,
    o_cluster: str | None,
    d_cluster: str | None,
    departure: datetime | None,
) -> RouteResult:
    global _down_until
    key = (o_cluster, d_cluster, _bucket(departure)) if o_cluster and d_cluster else None
    if key and (hit := _cache.get(key)) and time.monotonic() - hit[0] < TTL_S:
        return hit[1]
    if time.monotonic() < _down_until:
        return fallback_route(o_lat, o_lng, d_lat, d_lng)
    try:
        r = await client.compute(o_lat, o_lng, d_lat, d_lng, departure)
    except Exception as e:  # noqa: BLE001 - any provider failure falls back
        log.warning("routes api failed, using fallback", extra={"data": {"error": type(e).__name__}})
        if retryable(e):  # down or over its limit, not just this request
            _down_until = time.monotonic() + COOLDOWN_S
        return fallback_route(o_lat, o_lng, d_lat, d_lng)
    if key:
        _cache[key] = (time.monotonic(), r)
    return r
