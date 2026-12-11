"""Per-user sliding-window rate limits as a FastAPI dependency that also authenticates, and pacing for outgoing calls."""

import asyncio
import math
import time
from collections import defaultdict, deque

from fastapi import Depends, HTTPException

from app.auth import User, current_user

# shortcut: in-process counters, fine for one worker container; move to Postgres/Redis if we scale out.
_calls: dict[tuple[str, str], deque[float]] = defaultdict(deque)


def rate_limited(name: str, per_min: int, per_day: int | None = None):
    limits = [(per_min, 60)] + ([(per_day, 86_400)] if per_day else [])

    async def dep(user: User = Depends(current_user)) -> User:
        q, now = _calls[(name, user.id)], time.monotonic()
        while q and now - q[0] >= limits[-1][1]:
            q.popleft()
        for n, window in limits:
            if len(q) >= n and (wait := window - (now - q[-n])) > 0:  # q[-n]: the call that has to age out first
                raise HTTPException(429, "Too many requests; try again later.", headers={"Retry-After": str(math.ceil(wait))})
        q.append(now)
        return user

    return dep


class Pace:
    """Spreads outgoing calls out to at most `per_s` a second; callers wait their turn."""

    def __init__(self, per_s: float):
        self.gap, self.next = 1 / per_s, 0.0

    async def wait(self, n: int = 1) -> None:
        now = time.monotonic()
        at = max(now, self.next)
        self.next = at + n * self.gap
        await asyncio.sleep(at - now)
