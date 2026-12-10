"""Leave/pickup time rules. Pure functions; all inputs aware datetimes (UTC)."""

from dataclasses import dataclass, field
from datetime import datetime, timedelta


@dataclass(frozen=True)
class Buffers:
    flight_pre_min: int = 120
    train_pre_min: int = 30
    flight_exit_min: int = 30
    train_exit_min: int = 15
    slack_min: int = 15
    max_wait_min: int = 60

    @classmethod
    def from_config(cls, cfg: dict | None) -> "Buffers":
        return cls(**{k: int(v) for k, v in (cfg or {}).items() if k in cls.__dataclass_fields__})


@dataclass(frozen=True)
class MemberTimes:
    member_id: str
    travel_type: str  # train|flight|none
    scheduled_time: datetime | None
    delay_min: int
    window_start: datetime
    window_end: datetime
    is_host: bool = False


@dataclass
class Schedule:
    feasible: bool
    time: datetime | None  # leave_at (to_hub) or pickup_at (from_hub)
    infeasible_members: list[str] = field(default_factory=list)


def _m(minutes: int) -> timedelta:
    return timedelta(minutes=minutes)


def deadline(m: MemberTimes, b: Buffers) -> datetime:
    """to_hub: latest arrival at the hub for this member."""
    if m.travel_type == "none" or m.scheduled_time is None:
        return m.window_end
    pre = b.flight_pre_min if m.travel_type == "flight" else b.train_pre_min
    return m.scheduled_time + _m(m.delay_min) - _m(pre)


def ready_time(m: MemberTimes, b: Buffers) -> datetime:
    """from_hub: when this member is out of the station/airport."""
    if m.travel_type == "none" or m.scheduled_time is None:
        return m.window_start
    exit_ = b.flight_exit_min if m.travel_type == "flight" else b.train_exit_min
    return m.scheduled_time + _m(m.delay_min) + _m(exit_)


def _no_ticket(m: MemberTimes) -> bool:
    return m.travel_type == "none" or m.scheduled_time is None


def _mid(m: MemberTimes) -> datetime:
    return m.window_start + (m.window_end - m.window_start) / 2


def _in_window(m: MemberTimes, t: datetime) -> bool:
    return m.window_start <= t <= m.window_end


def _latest_leave(m: MemberTimes, duration_s: int, b: Buffers) -> datetime:
    """to_hub: without a ticket there is nothing to arrive for, so only the window limits the departure."""
    return m.window_end if _no_ticket(m) else deadline(m, b) - timedelta(seconds=duration_s) - _m(b.slack_min)


def preferred_time(direction: str, m: MemberTimes, duration_s: int, b: Buffers) -> datetime:
    """When this member alone would want the cab to leave (to_hub) or pick up (from_hub)."""
    if _no_ticket(m):
        return _mid(m)
    return _latest_leave(m, duration_s, b) if direction == "to_hub" else ready_time(m, b)


def fits(direction: str, m: MemberTimes, t: datetime, duration_s: int, b: Buffers) -> bool:
    if direction == "to_hub":
        return _in_window(m, t) and (_no_ticket(m) or t + timedelta(seconds=duration_s) <= deadline(m, b))
    return ready_time(m, b) <= t and not _from_hub_bad([m], t, b)


def _host_time(members: list[MemberTimes]) -> datetime:
    """Nobody has a ticket: the middle of the host's window, the time the host asked for."""
    return _mid(next((m for m in members if m.is_host), members[0]))


def _to_hub_time(members: list[MemberTimes], duration_s: int, b: Buffers) -> datetime:
    if all(_no_ticket(m) for m in members):
        return _host_time(members)
    return min(_latest_leave(m, duration_s, b) for m in members)


def _from_hub_time(members: list[MemberTimes], b: Buffers) -> datetime:
    return _host_time(members) if all(_no_ticket(m) for m in members) else max(ready_time(m, b) for m in members)


def _to_hub_bad(members: list[MemberTimes], leave_at: datetime) -> list[str]:
    return [m.member_id for m in members if not _in_window(m, leave_at)]


def _from_hub_bad(members: list[MemberTimes], pickup: datetime, b: Buffers) -> list[str]:
    return [
        m.member_id
        for m in members
        if pickup > m.window_end or (pickup < m.window_start if _no_ticket(m) else pickup - ready_time(m, b) > _m(b.max_wait_min))
    ]


def to_hub_schedule(members: list[MemberTimes], duration_s: int, b: Buffers) -> Schedule:
    """Leave so the earliest deadline is met; drop the member pulling it earliest until everyone's window fits."""
    active = list(members)
    removed: list[str] = []
    while active:
        leave_at = _to_hub_time(active, duration_s, b)
        bad = _to_hub_bad(active, leave_at)
        if not bad or all(_no_ticket(m) for m in active):
            return Schedule(not removed and not bad, leave_at, removed + bad)
        if len(active) == 1:
            break
        culprit = min(active, key=lambda m: (_latest_leave(m, duration_s, b), m.member_id))
        removed.append(culprit.member_id)
        active.remove(culprit)
    leave_at = _to_hub_time(members, duration_s, b) if members else None
    return Schedule(False, leave_at, removed + [m.member_id for m in active])


def from_hub_schedule(members: list[MemberTimes], b: Buffers) -> Schedule:
    """Pick up when the last member is ready; drop the latest-ready member until nobody waits too long."""
    active = list(members)
    removed: list[str] = []
    while active:
        pickup = _from_hub_time(active, b)
        bad = _from_hub_bad(active, pickup, b)
        if not bad or all(_no_ticket(m) for m in active):
            return Schedule(not removed and not bad, pickup, removed + bad)
        if len(active) == 1:
            break
        culprit = max(active, key=lambda m: (ready_time(m, b), m.member_id))
        removed.append(culprit.member_id)
        active.remove(culprit)
    pickup = _from_hub_time(members, b) if members else None
    return Schedule(False, pickup, removed + [m.member_id for m in active])


def schedule(direction: str, members: list[MemberTimes], duration_s: int, b: Buffers) -> Schedule:
    return to_hub_schedule(members, duration_s, b) if direction == "to_hub" else from_hub_schedule(members, b)


def suggest_time(direction: str, travel_type: str, when: datetime, duration_s: int, b: Buffers) -> datetime:
    """/estimate: leave_at for one traveller (to_hub) or pickup time (from_hub)."""
    m = MemberTimes("x", travel_type, when, 0, when, when)  # travel_type none: `when` is the arrive-by / ready time
    return deadline(m, b) - timedelta(seconds=duration_s) - _m(b.slack_min) if direction == "to_hub" else ready_time(m, b)
