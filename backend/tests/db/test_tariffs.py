"""Published rates (migration 20261211000002) price every route the app offers."""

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


async def test_every_route_and_vehicle_has_a_published_rate(fare):
    for hub in KM:
        for route in (f"VIT->{hub}", f"{hub}->VIT"):
            for vehicle in CABS + (("auto",) if hub == "KPD" else ()):
                assert (await fare(route, vehicle)).basis == "tariff", (route, vehicle)


async def test_rates_match_the_published_cards(fare):
    r = await fare("VIT->MAA", "sedan")  # km x 14-15 + 400 driver + 95 toll
    assert (r.low, r.high) == (135 * 14 + 495, round((135 * 15 + 495) * 1.15))
    r = await fare("KPD->VIT", "sedan")  # 100 covers the first 3 km
    assert (r.low, r.high) == (100, 115)
    assert (await fare("VIT->KPD", "auto")).low == 80  # 50 for 1.8 km + 25/km


async def test_bigger_vehicles_never_cost_less(fare):
    for hub in KM:
        lows = [(await fare(f"VIT->{hub}", v)).low for v in CABS]
        assert lows == sorted(lows), (hub, lows)


async def test_night_auto_costs_half_as_much_again(fare):
    night = datetime(2026, 12, 14, 18, 0, tzinfo=UTC)  # 23:30 IST
    assert (await fare("VIT->KPD", "auto", night)).low == 120
    assert (await fare("VIT->KPD", "sedan", night)).low == 100
