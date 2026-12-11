"""Student prices (migration 20261211000003) cover every route the app offers."""

from datetime import UTC, datetime

import pytest

from app.db import get_config
from app.services.fares import fare_for

pytestmark = pytest.mark.db
NOON = datetime(2026, 12, 14, 6, 30, tzinfo=UTC)  # Monday 12:00 IST
KM = {"KPD": 3, "MAA": 135, "MAS": 140, "BLR": 210, "SBC": 210}
CABS = ("hatchback", "sedan", "suv", "innova")


@pytest.fixture
async def fare(conn):
    await conn.execute("delete from public.fare_reports")  # rolled back: prices must come from tariffs
    cfg = await get_config(conn)

    async def get(route: str, vehicle: str, at: datetime = NOON):
        hub = next(h for h in KM if h in route)
        return await fare_for(conn, route, vehicle, at, KM[hub] * 1000, cfg)

    return get


async def test_every_route_and_vehicle_has_a_price(fare):
    for hub in KM:
        for route in (f"VIT->{hub}", f"{hub}->VIT"):
            for vehicle in CABS + (("auto",) if hub == "KPD" else ()):
                assert (await fare(route, vehicle)).basis == "tariff", (route, vehicle)


async def test_prices_are_shown_exactly_as_students_gave_them(fare):
    for route, vehicle, price in (
        ("VIT->MAA", "sedan", 3284),
        ("MAA->VIT", "suv", 6000),
        ("VIT->MAS", "hatchback", 3424),
        ("BLR->VIT", "sedan", 5373),
        ("VIT->SBC", "suv", 9528),
        ("KPD->VIT", "sedan", 236),
        ("VIT->KPD", "auto", 200),
    ):
        r = await fare(route, vehicle)
        assert (r.low, r.high) == (price, price), (route, vehicle)
    r = await fare("KPD->VIT", "auto")  # drivers at the station ask for more
    assert (r.low, r.high) == (200, 300)


async def test_bigger_vehicles_never_cost_less(fare):
    for hub in KM:
        lows = [(await fare(f"VIT->{hub}", v)).low for v in CABS]
        assert lows == sorted(lows), (hub, lows)
