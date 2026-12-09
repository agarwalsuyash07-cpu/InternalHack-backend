from datetime import date

import httpx
import pytest

from app.clients.travel import AeroDataBoxClient, ProviderError, RailRadarClient


def client(cls, status, body):
    http = httpx.AsyncClient(base_url="https://x", transport=httpx.MockTransport(lambda r: httpx.Response(status, json=body)))
    return cls("k", http)


async def test_railradar_delay_and_cancel():
    st = await client(RailRadarClient, 200, {"success": True, "data": {"delayMinutes": 42, "status": "RUNNING"}}).fetch(
        "12608", date(2026, 12, 10)
    )
    assert (st.dep_delay_min, st.arr_delay_min, st.status) == (42, 42, "ok")
    st = await client(RailRadarClient, 200, {"data": {"status": "CANCELLED"}}).fetch("12608", date(2026, 12, 10))
    assert st.status == "cancelled" and st.dep_delay_min is None


@pytest.mark.parametrize("status,retryable", [(429, True), (503, True), (404, False), (422, False)])
async def test_http_errors(status, retryable):
    with pytest.raises(ProviderError) as e:
        await client(RailRadarClient, status, {}).fetch("1", date(2026, 12, 10))
    assert e.value.retryable is retryable and e.value.status_code == status


async def test_aerodatabox_leg_delays_array_body():
    leg = lambda s, r: {"scheduledTime": {"utc": s}, "revisedTime": {"utc": r}}  # noqa: E731
    arr = {"scheduledTime": {"utc": "2026-12-10 12:00Z"}, "predictedTime": {"utc": "2026-12-10 12:40Z"}}
    body = [{"status": "Departed", "departure": leg("2026-12-10 10:00Z", "2026-12-10 10:25Z"), "arrival": arr}]
    st = await client(AeroDataBoxClient, 200, body).fetch("6E123", date(2026, 12, 10))
    assert (st.dep_delay_min, st.arr_delay_min, st.status) == (25, 40, "departed")
    assert st.delay_for("arrival") == 40


async def test_aerodatabox_object_body_and_cancel():
    st = await client(AeroDataBoxClient, 200, {"status": "Canceled"}).fetch("6E1", date(2026, 12, 10))
    assert st.status == "cancelled" and st.dep_delay_min is None


def avstack(body: dict, seen: list | None = None):
    from app.clients.travel import AviationstackClient

    def handler(r: httpx.Request) -> httpx.Response:
        if seen is not None:
            seen.append(r)
        return httpx.Response(200, json=body)

    return AviationstackClient("k", httpx.AsyncClient(base_url="https://x", transport=httpx.MockTransport(handler)))


def av_flight(day: str, status: str = "active", dep_delay=25, arr_delay=18, **over) -> dict:
    # Shape seen live on 2026-12-09: local times labelled +00:00, delays in minutes.
    f = {
        "flight_date": day,
        "flight_status": status,
        "flight": {"iata": "6E5123"},
        "departure": {"scheduled": f"{day}T08:15:00+00:00", "estimated": f"{day}T08:40:00+00:00", "delay": dep_delay},
        "arrival": {"scheduled": f"{day}T09:30:00+00:00", "estimated": None, "delay": arr_delay},
    }
    f.update(over)
    return f


async def test_aviationstack_picks_the_travel_date_and_reads_delays():
    seen: list[httpx.Request] = []
    body = {"data": [av_flight("2026-12-09", "landed", 5, 5), av_flight("2026-12-10")]}
    st = await avstack(body, seen).fetch("6e 5123", date(2026, 12, 10))
    assert (st.dep_delay_min, st.arr_delay_min, st.status) == (25, 18, "departed")
    q = seen[0].url.params
    assert (seen[0].url.path, q["flight_iata"], q["access_key"]) == ("/v1/flights", "6E5123", "k")


async def test_aviationstack_delay_from_estimated_when_delay_missing():
    f = av_flight("2026-12-10", "scheduled", None, None)
    st = await avstack({"data": [f]}).fetch("6E5123", date(2026, 12, 10))
    assert (st.dep_delay_min, st.arr_delay_min, st.status) == (25, None, "ok")


@pytest.mark.parametrize("status,mapped", [("landed", "arrived"), ("cancelled", "cancelled"), ("diverted", "ok")])
async def test_aviationstack_status_mapping(status, mapped):
    st = await avstack({"data": [av_flight("2026-12-10", status)]}).fetch("6E5123", date(2026, 12, 10))
    assert st.status == mapped


async def test_aviationstack_no_flight_that_day():
    with pytest.raises(ProviderError) as e:
        await avstack({"data": [av_flight("2026-12-09")]}).fetch("6E5123", date(2026, 12, 10))
    assert e.value.retryable is False


@pytest.mark.parametrize(
    "code,retryable", [("usage_limit_reached", True), ("rate_limit_reached", True), ("invalid_access_key", False)]
)
async def test_aviationstack_error_bodies(code, retryable):
    with pytest.raises(ProviderError) as e:
        await avstack({"error": {"code": code, "message": "x"}}).fetch("6E5123", date(2026, 12, 10))
    assert e.value.retryable is retryable
