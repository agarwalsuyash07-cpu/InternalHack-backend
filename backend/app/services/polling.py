"""Adaptive polling schedule for one travel item. Pure; all datetimes aware (UTC)."""

from dataclasses import dataclass
from datetime import datetime, timedelta

TOLERANCE = timedelta(seconds=60)  # scheduler wakes every 5 min; don't miss a 10-min slot by a few seconds


@dataclass(frozen=True)
class PollCfg:
    start_before_min: int = 360
    slow_until_min: int = 120
    slow_every_min: int = 30
    fast_every_min: int = 10
    arrival_grace_min: int = 30

    @classmethod
    def from_config(cls, cfg: dict | None) -> "PollCfg":
        return cls(**{k: int(v) for k, v in (cfg or {}).items() if k in cls.__dataclass_fields__})


def is_due(
    now: datetime, scheduled: datetime, delay_min: int, leg: str, state: str, last_fetch: datetime | None, cfg: PollCfg
) -> bool:
    """leg: departure (to_hub members) | arrival (from_hub members). state: member travel_status for the item."""
    if state in ("cancelled", "arrived") or (leg == "departure" and state == "departed"):
        return False
    eta = scheduled + timedelta(minutes=delay_min)
    if leg == "departure" and now > eta:
        return False
    if leg == "arrival" and now > eta + timedelta(minutes=cfg.arrival_grace_min):
        return False
    if now < eta - timedelta(minutes=cfg.start_before_min):
        return False
    slow = eta - now > timedelta(minutes=cfg.slow_until_min)
    every = timedelta(minutes=cfg.slow_every_min if slow else cfg.fast_every_min)
    return last_fetch is None or now - last_fetch >= every - TOLERANCE
