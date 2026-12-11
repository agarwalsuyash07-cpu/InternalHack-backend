from datetime import UTC, datetime

from app.services.fares import (
    IST,
    FareRange,
    ceil10,
    daypart,
    daytype,
    fare_range,
    night_auto_rate,
    per_head,
    percentile,
    tariff_price,
)

CFG = {"min_bucket_fares": 5, "tariff_markup": [1.0, 1.15], "default_per_km": {"sedan": 16}}


def test_daypart_uses_ist():
    assert daypart(datetime(2026, 12, 10, 2, 0, tzinfo=UTC)) == "morning"  # 07:30 IST
    assert daypart(datetime(2026, 12, 10, 13, 0, tzinfo=UTC)) == "evening"  # 18:30 IST
    assert daypart(datetime(2026, 12, 10, 18, 0, tzinfo=UTC)) == "night"  # 23:30 IST


def test_daytype():
    sat = datetime(2026, 12, 12, 6, 0, tzinfo=UTC)
    assert daytype(sat) == "weekend"
    assert daytype(datetime(2026, 12, 10, 6, 0, tzinfo=UTC)) == "weekday"
    assert daytype(sat, ["2026-12-12"]) == "vacation_peak"
    assert daytype(datetime(2026, 12, 10, 20, 0, tzinfo=UTC), ["2026-12-11"]) == "vacation_peak"  # IST next day


def test_percentile_matches_numpy():
    assert percentile([1, 2, 3, 4], 0.25) == 1.75
    assert percentile([10], 0.75) == 10


def test_bucket_used_when_enough():
    r = fare_range([2800, 2900, 3000, 3100, 3200], [], [], 135000, "sedan", CFG)
    assert r == FareRange(2900, 3100, "paid_fares", 5)


def test_falls_back_to_route_vehicle_then_tariff_then_distance():
    r = fare_range([3000] * 4, [2000, 2100, 2200, 2300, 2400, 2500], [], 135000, "sedan", CFG)
    assert r.basis == "paid_fares" and r.n == 6
    r = fare_range([], [3000] * 4, [{"package_price": 2900, "included_km": 140}], 135000, "sedan", CFG)
    assert r == FareRange(2900, round(2900 * 1.15), "tariff", 1)
    r = fare_range([], [], [], 100000, "sedan", CFG)
    assert r == FareRange(1600, 1840, "distance", 0)


def test_tariff_price_variants():
    assert tariff_price({"base_fare": 150, "per_km": 20}, 5.5) == 260
    assert tariff_price({"package_price": 2900, "included_km": 140, "per_km": 14}, 150) == 2900 + 140
    assert tariff_price({"base_fare": None, "per_km": None}, 10) is None


def test_per_head_rounds_up_to_10():
    assert ceil10(701) == 710 and ceil10(700) == 700
    assert per_head(FareRange(2900, 3100, "paid_fares", 5), 3) == (970, 1040)
    assert per_head(FareRange(100, 200, "distance", 0), 0) == (100, 200)


def test_night_auto_rate_is_10pm_to_5am_and_autos_only():
    est, paid = FareRange(80, 92, "tariff", 1), FareRange(80, 92, "paid_fares", 5)
    at = {h: datetime(2026, 12, 14, h, 0, tzinfo=IST) for h in (4, 5, 21, 22)}
    assert night_auto_rate(est, "auto", at[22]) == night_auto_rate(est, "auto", at[4]) == FareRange(120, 138, "tariff", 1)
    assert night_auto_rate(est, "auto", at[5]) == night_auto_rate(est, "auto", at[21]) == est
    assert night_auto_rate(est, "sedan", at[22]) == est
    assert night_auto_rate(paid, "auto", at[22]) == paid  # what people paid already includes it
