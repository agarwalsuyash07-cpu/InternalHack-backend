from datetime import UTC, datetime, timedelta

from app.services.scheduler_math import (
    Buffers,
    MemberTimes,
    fits,
    from_hub_schedule,
    preferred_time,
    suggest_time,
    to_hub_schedule,
)

B = Buffers()
T = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)


def mins(n):
    return timedelta(minutes=n)


def mt(mid, ttype, sched, delay=0, ws=None, we=None, host=False):
    return MemberTimes(mid, ttype, sched, delay, ws or T - mins(600), we or T + mins(600), host)


def test_to_hub_flight_and_train_earliest_deadline_wins():
    # Flight at 12:00 -> arrive by 10:00; train at 11:00 -> arrive by 10:30. Drive 2h45.
    s = to_hub_schedule([mt("f", "flight", T), mt("t", "train", T - mins(60))], 9900, B)
    assert s.feasible and s.time == T - mins(120) - timedelta(seconds=9900) - mins(15)


def test_to_hub_delay_moves_leave_later():
    base = to_hub_schedule([mt("a", "train", T)], 900, B).time
    delayed = to_hub_schedule([mt("a", "train", T, delay=35)], 900, B).time
    assert delayed - base == mins(35)


def test_to_hub_nobody_has_a_ticket_leaves_mid_window_of_the_host():
    # VIT -> MAA, 18:00 +/- 30 min, 2h45 drive: the cab leaves at 18:00, not 3 hours earlier.
    host = mt("h", "none", None, ws=T - mins(30), we=T + mins(30), host=True)
    rider = mt("n", "none", None, ws=T - mins(60), we=T + mins(20))
    s = to_hub_schedule([rider, host], 9900, B)
    assert s.feasible and s.time == T


def test_to_hub_rider_whose_window_misses_the_hosts_time_is_out():
    host = mt("h", "none", None, ws=T - mins(30), we=T + mins(30), host=True)
    rider = mt("n", "none", None, ws=T - mins(60), we=T - mins(10))
    s = to_hub_schedule([host, rider], 9900, B)
    assert not s.feasible and s.infeasible_members == ["n"] and s.time == T


def test_to_hub_ticket_sets_the_time_and_no_ticket_window_end_caps_it():
    # Train at 12:00 -> arrive by 11:30 -> leave by 11:00 with a 15 min drive + 15 min slack.
    train = mt("t", "train", T)
    assert to_hub_schedule([train, mt("n", "none", None, ws=T - mins(120), we=T)], 900, B).time == T - mins(60)
    assert to_hub_schedule([train, mt("n", "none", None, ws=T - mins(120), we=T - mins(80))], 900, B).time == T - mins(80)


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


def test_from_hub_nobody_has_a_ticket_picks_up_mid_window_of_the_host():
    s = from_hub_schedule([mt("n", "none", None, ws=T - mins(30), we=T + mins(30), host=True)], B)
    assert s.feasible and s.time == T


def test_from_hub_no_ticket_rider_only_needs_the_window():
    # Ready since 10:00, train rider out at 12:15: past the 60 min wait limit, but inside the no-ticket rider's window.
    s = from_hub_schedule([mt("n", "none", None, ws=T - mins(120), we=T + mins(60)), mt("t", "train", T)], B)
    assert s.feasible and s.time == T + mins(15)


def test_fits_no_ticket_rider_by_window_only():
    n = mt("n", "none", None, ws=T - mins(30), we=T + mins(30))
    assert fits("to_hub", n, T, 9900, B) and fits("from_hub", n, T, 9900, B)
    assert not fits("to_hub", n, T + mins(31), 9900, B) and not fits("from_hub", n, T - mins(31), 9900, B)


def test_fits_ticket_rider_must_make_the_deadline():
    t = mt("t", "train", T)  # arrive by 11:30
    assert fits("to_hub", t, T - mins(60), 1800, B) and not fits("to_hub", t, T - mins(59), 1800, B)


def test_preferred_time():
    n = mt("n", "none", None, ws=T - mins(30), we=T + mins(30))
    assert preferred_time("to_hub", n, 9900, B) == preferred_time("from_hub", n, 9900, B) == T
    assert preferred_time("to_hub", mt("t", "train", T), 900, B) == T - mins(60)
    assert preferred_time("from_hub", mt("t", "train", T), 900, B) == T + mins(15)


def test_buffers_from_config_ignores_unknown():
    assert Buffers.from_config({"max_wait_min": "45", "junk": 1}).max_wait_min == 45


def test_suggest_time():
    assert suggest_time("to_hub", "flight", T, 3600, B) == T - mins(120 + 60 + 15)
    assert suggest_time("from_hub", "train", T, 3600, B) == T + mins(15)
    assert suggest_time("to_hub", "none", T, 600, B) == T - mins(25)


def test_empty_members():
    assert from_hub_schedule([], B).feasible is False
