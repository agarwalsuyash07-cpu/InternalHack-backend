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
