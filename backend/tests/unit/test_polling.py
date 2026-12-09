from datetime import UTC, datetime, timedelta

from app.services.polling import PollCfg, is_due

C = PollCfg()
S = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)


def m(n):
    return timedelta(minutes=n)


def due(now, last=None, leg="departure", state="ok", delay=0):
    return is_due(now, S, delay, leg, state, last, C)


def test_not_before_six_hours():
    assert not due(S - m(361))
    assert due(S - m(359))


def test_slow_then_fast_interval():
    assert not due(S - m(200), last=S - m(215))  # 15 min since last; slow window needs 30
    assert due(S - m(200), last=S - m(230))
    assert not due(S - m(60), last=S - m(65))  # fast window needs 10
    assert due(S - m(60), last=S - m(70))
    assert due(S - m(60), last=S - m(69) - timedelta(seconds=30))  # inside tolerance


def test_departure_stops_after_eta_or_departed():
    assert not due(S + m(1))
    assert due(S + m(20), delay=30)  # delayed train hasn't left yet
    assert not due(S - m(30), state="departed")


def test_arrival_keeps_polling_until_grace_or_arrived():
    assert due(S + m(20), leg="arrival")
    assert not due(S + m(31), leg="arrival")
    assert due(S + m(60), leg="arrival", delay=40)
    assert not due(S - m(5), leg="arrival", state="arrived")


def test_cancelled_never_due():
    assert not due(S - m(30), state="cancelled")


def test_config_parse():
    assert PollCfg.from_config({"fast_every_min": "5", "x": 1}).fast_every_min == 5
