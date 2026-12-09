from datetime import UTC, datetime, timedelta

from app.services.scheduler_math import Buffers, MemberTimes, from_hub_schedule, suggest_time, to_hub_schedule

B = Buffers()
T = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)


def mins(n):
    return timedelta(minutes=n)


def mt(mid, ttype, sched, delay=0, ws=None, we=None):
    return MemberTimes(mid, ttype, sched, delay, ws or T - mins(600), we or T + mins(600))


def test_to_hub_flight_and_train_earliest_deadline_wins():
    # Flight at 12:00 -> arrive by 10:00; train at 11:00 -> arrive by 10:30. Drive 2h45.
    s = to_hub_schedule([mt("f", "flight", T), mt("t", "train", T - mins(60))], 9900, B)
    assert s.feasible and s.time == T - mins(120) - timedelta(seconds=9900) - mins(15)


def test_to_hub_delay_moves_leave_later():
    base = to_hub_schedule([mt("a", "train", T)], 900, B).time
    delayed = to_hub_schedule([mt("a", "train", T, delay=35)], 900, B).time
    assert delayed - base == mins(35)


def test_to_hub_none_uses_window_end():
    s = to_hub_schedule([mt("n", "none", None, ws=T - mins(120), we=T)], 600, B)
    assert s.feasible and s.time == T - mins(10) - mins(15)


def test_to_hub_infeasible_names_the_early_member():
    # a's flight forces leaving ~06:45, outside b's window (from 09:00).
    a = mt("a", "flight", T - mins(60), ws=T - mins(400), we=T)
    b = mt("b", "none", None, ws=T - mins(180), we=T + mins(60))
    s = to_hub_schedule([a, b], 3600, B)
    assert not s.feasible and s.infeasible_members == ["a"]


def test_from_hub_pickup_is_last_ready():
    s = from_hub_schedule([mt("f", "flight", T), mt("t", "train", T + mins(20))], B)
    assert s.feasible and s.time == T + mins(35)


def test_from_hub_small_delay_moves_pickup():
    s = from_hub_schedule([mt("a", "train", T, delay=35), mt("b", "train", T)], B)
    assert s.feasible and s.time == T + mins(50)


def test_from_hub_big_delay_names_delayed_member():
    s = from_hub_schedule([mt("late", "train", T, delay=180), mt("b", "train", T), mt("c", "flight", T)], B)
    assert not s.feasible and s.infeasible_members == ["late"] and s.time == T + mins(30)


def test_from_hub_window_end_violation():
    s = from_hub_schedule([mt("a", "train", T, we=T + mins(10))], B)
    assert not s.feasible and s.infeasible_members == ["a"]


def test_from_hub_none_uses_window_start():
    s = from_hub_schedule([mt("n", "none", None, ws=T)], B)
    assert s.feasible and s.time == T


def test_buffers_from_config_ignores_unknown():
    assert Buffers.from_config({"max_wait_min": "45", "junk": 1}).max_wait_min == 45


def test_suggest_time():
    assert suggest_time("to_hub", "flight", T, 3600, B) == T - mins(120 + 60 + 15)
    assert suggest_time("from_hub", "train", T, 3600, B) == T + mins(15)
    assert suggest_time("to_hub", "none", T, 600, B) == T - mins(25)


def test_empty_members():
    assert from_hub_schedule([], B).feasible is False
