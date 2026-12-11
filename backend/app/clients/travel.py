"""Live train/flight status providers (Real + Mock). Each returns departure and arrival delay in minutes."""

from dataclasses import dataclass, field
from datetime import date, datetime
from typing import Protocol

import asyncpg
import httpx

from app.config import get_settings


@dataclass(frozen=True)
class TravelStatus:
    dep_delay_min: int | None
    arr_delay_min: int | None
    status: str  # ok | departed | arrived | cancelled
    status_text: str
    raw: dict = field(default_factory=dict)

    def delay_for(self, leg: str) -> int | None:
        return self.dep_delay_min if leg == "departure" else self.arr_delay_min


class ProviderError(Exception):
    def __init__(self, msg: str, retryable: bool, status_code: int | None = None):
        super().__init__(msg)
        self.retryable, self.status_code = retryable, status_code


class TravelClient(Protocol):
    provider: str

    async def fetch(self, travel_no: str, travel_date: date) -> TravelStatus: ...


async def _get(http: httpx.AsyncClient, url: str, **kw) -> dict | list:
    try:
        r = await http.get(url, timeout=10, **kw)
    except httpx.TransportError as e:
        raise ProviderError(type(e).__name__, retryable=True) from e
    if r.status_code == 429 or r.status_code >= 500:
        raise ProviderError(f"http {r.status_code}", retryable=True, status_code=r.status_code)
    if r.status_code >= 400:
        raise ProviderError(f"http {r.status_code}", retryable=False, status_code=r.status_code)
    return r.json()


class RailRadarClient:
    """GET /v1/trains/{no}/live?date= (train's start date at source)."""

    provider = "railradar"

    def __init__(self, api_key: str, http: httpx.AsyncClient | None = None):
        self.http = http or httpx.AsyncClient(base_url="https://api.railradar.in")
        self.headers = {"Authorization": f"Bearer {api_key}"}

    async def fetch(self, travel_no: str, travel_date: date) -> TravelStatus:
        body = await _get(
            self.http, f"/v1/trains/{travel_no}/live", params={"date": travel_date.isoformat()}, headers=self.headers
        )
        data = body.get("data") or {}
        text = str(data.get("status") or "")
        # TODO(verify): status enum not published, only cancellation is mapped: https://railradar.in/docs
        # Departed/arrived at *our* station is unknown (no station code), so polling stops by the time rule.
        status = "cancelled" if "cancel" in text.lower() else "ok"
        delay = data.get("delayMinutes")
        delay = int(delay) if isinstance(delay, int | float) else None
        return TravelStatus(delay, delay, status, text, {"delayMinutes": delay, "status": text})


def _minutes_late(sched: str | None, est: str | None) -> int | None:
    if not (sched and est):
        return None
    t = lambda s: datetime.fromisoformat(s.replace(" ", "T"))  # noqa: E731
    return round((t(est) - t(sched)).total_seconds() / 60)


class AviationstackClient:
    """Aviationstack real-time flights: GET /v1/flights?flight_iata= (the flight_date filter is paid-only, so the
    day is picked here). Times are local but labelled +00:00, so only differences and `delay` (minutes) are used.
    Docs: https://docs.apilayer.com/aviationstack/docs/api-documentation"""

    provider = "aviationstack"
    STATUS = {"active": "departed", "landed": "arrived", "cancelled": "cancelled"}

    def __init__(self, api_key: str, http: httpx.AsyncClient | None = None):
        self.http = http or httpx.AsyncClient(base_url="https://api.aviationstack.com")
        self.api_key = api_key

    async def fetch(self, travel_no: str, travel_date: date) -> TravelStatus:
        ident = travel_no.replace(" ", "").upper()
        body = await _get(self.http, "/v1/flights", params={"flight_iata": ident, "access_key": self.api_key})
        if err := body.get("error"):
            code = str(err.get("code") or "error")
            # Quota errors cool the provider down like a 429; anything else (bad key, bad params) is final.
            raise ProviderError(f"aviationstack {code}", retryable="limit" in code, status_code=429 if "limit" in code else 400)
        f = next((x for x in body.get("data") or [] if x.get("flight_date") == travel_date.isoformat()), None)
        if f is None:
            raise ProviderError("no flight on that date", retryable=False, status_code=204)
        dep, arr = f.get("departure") or {}, f.get("arrival") or {}
        dep_delay, arr_delay = (
            leg["delay"] if isinstance(leg.get("delay"), int) else _minutes_late(leg.get("scheduled"), leg.get("estimated"))
            for leg in (dep, arr)
        )
        text = str(f.get("flight_status") or "")
        return TravelStatus(
            dep_delay, arr_delay, self.STATUS.get(text, "ok"), text, {"status": text, "dep": dep_delay, "arr": arr_delay}
        )


class MockTravelClient:
    """Reads public.mock_travel_status (set by /demo/inject-delay). No row: on time, or LookupError when
    used as a demo override in front of real providers. status_text 'down': outage."""

    def __init__(self, pool: asyncpg.Pool, travel_type: str, provider: str = "mock", override: bool = False):
        self.pool, self.travel_type, self.provider, self.override = pool, travel_type, provider, override

    async def fetch(self, travel_no: str, travel_date: date) -> TravelStatus:
        r = await self.pool.fetchrow(
            "select delay_min, status_text from public.mock_travel_status "
            "where travel_type = $1 and travel_no = $2 and travel_date = $3",
            self.travel_type,
            travel_no,
            travel_date,
        )
        if r is None:
            if self.override:
                raise LookupError("no demo override")
            return TravelStatus(0, 0, "ok", "running")
        text = r["status_text"]
        if text == "down":
            raise ProviderError("mock outage", retryable=True, status_code=503)
        status = {"departed": "departed", "arrived": "arrived", "cancelled": "cancelled"}.get(text, "ok")
        return TravelStatus(r["delay_min"], r["delay_min"], status, text, {"delay_min": r["delay_min"], "status": text})


def get_travel_clients(pool: asyncpg.Pool) -> dict[str, list[TravelClient]]:
    """travel_type -> provider chain, primary first."""
    s = get_settings()
    if s.travel_provider == "mock":
        return {"train": [MockTravelClient(pool, "train")], "flight": [MockTravelClient(pool, "flight")]}
    # Demo rows (/demo/inject-delay) win over real providers and cost no quota.
    flights: list[TravelClient] = [MockTravelClient(pool, "flight", "demo", override=True)]
    if s.aviationstack_key:
        flights.append(AviationstackClient(s.aviationstack_key))
    return {
        "train": [MockTravelClient(pool, "train", "demo", override=True), RailRadarClient(s.railradar_api_key)],
        "flight": flights,
    }
