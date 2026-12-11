from datetime import UTC, datetime, timedelta

import httpx
import pytest

from app.clients import routes_api
from app.clients.routes_api import MockRoutesClient, QuotaExceeded, TomTomRoutesClient, encode_polyline

BODY = {
    "routes": [
        {
            "summary": {"lengthInMeters": 135000, "travelTimeInSeconds": 9900, "trafficDelayInSeconds": 300},
            "legs": [{"points": [{"latitude": 38.5, "longitude": -120.2}, {"latitude": 40.7, "longitude": -120.95}]}],
        }
    ]
}


def tomtom(seen: list[httpx.Request], status: int = 200, body: dict = BODY, quota: int = 99) -> TomTomRoutesClient:
    left = iter(range(quota))

    async def take() -> bool:
        return next(left, None) is not None

    def handler(r: httpx.Request) -> httpx.Response:
        seen.append(r)
        return httpx.Response(status, json=body)

    return TomTomRoutesClient("k", take, httpx.AsyncClient(transport=httpx.MockTransport(handler)))


def test_encode_polyline_matches_google_reference():
    # Reference example from Google's encoded polyline algorithm docs.
    pts = [(38.5, -120.2), (40.7, -120.95), (43.252, -126.453)]
    assert encode_polyline(pts) == "_p~iF~ps|U_ulLnnqC_mqNvxq`@"


async def test_tomtom_parses_route_and_sends_traffic_aware_request():
    seen: list[httpx.Request] = []
    depart = datetime.now(UTC) + timedelta(hours=3)
    r = await tomtom(seen).compute(12.97, 79.16, 13.0, 80.17, depart)
    assert (r.distance_m, r.duration_s, r.approximate) == (135000, 9900, False)
    assert r.polyline == encode_polyline([(38.5, -120.2), (40.7, -120.95)])
    req = seen[0]
    assert req.url.path == "/routing/1/calculateRoute/12.97,79.16:13.0,80.17/json"
    q = req.url.params
    assert (q["key"], q["travelMode"], q["traffic"], q["routeType"]) == ("k", "car", "true", "fastest")
    assert q["departAt"] == depart.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


async def test_tomtom_omits_past_departure():
    seen: list[httpx.Request] = []
    await tomtom(seen).compute(12.97, 79.16, 13.0, 80.17, datetime.now(UTC) - timedelta(hours=1))
    assert "departAt" not in seen[0].url.params


async def test_tomtom_is_not_called_once_the_quota_is_used_up():
    seen: list[httpx.Request] = []
    with pytest.raises(QuotaExceeded):
        await tomtom(seen, quota=0).compute(12.97, 79.16, 13.0, 80.17)
    assert seen == []


async def test_every_retry_takes_from_the_quota():
    seen: list[httpx.Request] = []
    with pytest.raises(QuotaExceeded):
        await tomtom(seen, status=503, quota=2).compute(12.97, 79.16, 13.0, 80.17)
    assert len(seen) == 2


def test_client_selection(monkeypatch):
    class S:
        routes_provider, tomtom_api_key = "tomtom", "k"

    monkeypatch.setattr(routes_api, "get_settings", lambda: S)
    assert isinstance(routes_api.get_routes_client(None, {}), TomTomRoutesClient)
    S.tomtom_api_key = ""  # no key -> mock, never a broken real client
    assert isinstance(routes_api.get_routes_client(None, {}), MockRoutesClient)
