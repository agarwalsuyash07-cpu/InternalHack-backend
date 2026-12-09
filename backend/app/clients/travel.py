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


def _parse_utc(t: dict | None) -> datetime | None:
    s = (t or {}).get("utc")
    return datetime.fromisoformat(s.replace(" ", "T").replace("Z", "+00:00")) if s else None


def _leg_delay(leg: dict | None) -> int | None:
    leg = leg or {}
    sched = _parse_utc(leg.get("scheduledTime"))
    best = next((v for k in ("runwayTime", "revisedTime", "predictedTime") if (v := _parse_utc(leg.get(k)))), None)
    return round((best - sched).total_seconds() / 60) if sched and best else None


def _flight_status(text: str) -> str:
    low = text.lower()
    return "cancelled" if "cancel" in low else {"departed": "departed", "arrived": "arrived"}.get(low, "ok")


class AeroDataBoxClient:
    """API.market AeroDataBox: GET /flights/Number/{no}/{date}?dateLocalRole=Both."""

    provider = "aerodatabox"

    def __init__(self, api_key: str, http: httpx.AsyncClient | None = None):
        self.http = http or httpx.AsyncClient(base_url="https://prod.api.market/api/v1/aedbx/aerodatabox")
        self.headers = {"x-api-market-key": api_key}

    async def fetch(self, travel_no: str, travel_date: date) -> TravelStatus:
        body = await _get(
            self.http,
            f"/flights/Number/{travel_no}/{travel_date.isoformat()}",
            params={"dateLocalRole": "Both"},
            headers=self.headers,
        )
        # TODO(verify): array vs object body: https://doc.aerodatabox.com/
        f = (body[0] if body else {}) if isinstance(body, list) else body
        if not f:
            raise ProviderError("no flight", retryable=False, status_code=204)
        text = str(f.get("status") or "")
        dep, arr = _leg_delay(f.get("departure")), _leg_delay(f.get("arrival"))
        return TravelStatus(dep, arr, _flight_status(text), text, {"status": text, "dep": dep, "arr": arr})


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


class AeroApiClient:
    """FlightAware AeroAPI: GET /aeroapi/flights/{ident}."""

    provider = "aeroapi"

    def __init__(self, api_key: str, http: httpx.AsyncClient | None = None):
        self.http = http or httpx.AsyncClient(base_url="https://aeroapi.flightaware.com")
        self.headers = {"x-apikey": api_key}

    async def fetch(self, travel_no: str, travel_date: date) -> TravelStatus:
        # TODO(verify): field names unconfirmed: https://www.flightaware.com/aeroapi/portal/documentation
        body = await _get(self.http, f"/aeroapi/flights/{travel_no}", headers=self.headers)
        flights = body.get("flights") or []
        f = next((x for x in flights if str(x.get("scheduled_out", "")).startswith(travel_date.isoformat())), None)
        if f is None:
            raise ProviderError("no flight", retryable=False, status_code=204)
        text = str(f.get("status") or "")
        status = (
            "cancelled"
            if f.get("cancelled")
            else "arrived"
            if "arrived" in text.lower()
            else "departed"
            if f.get("actual_out")
            else "ok"
        )
        dep, arr = (
            round(v / 60) if isinstance(v, int | float) else None for v in (f.get("departure_delay"), f.get("arrival_delay"))
        )
        return TravelStatus(dep, arr, status, text, {"status": text, "dep": dep, "arr": arr})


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
    if s.aerodatabox_api_key:
        flights.append(AeroDataBoxClient(s.aerodatabox_api_key))
    if s.aeroapi_key:
        flights.append(AeroApiClient(s.aeroapi_key))
    return {
        "train": [MockTravelClient(pool, "train", "demo", override=True), RailRadarClient(s.railradar_api_key)],
        "flight": flights,
    }
