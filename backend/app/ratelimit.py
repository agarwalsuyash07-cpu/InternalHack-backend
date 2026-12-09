"""Per-user sliding-window rate limits as a FastAPI dependency that also authenticates."""

import time
from collections import defaultdict, deque

from fastapi import Depends, HTTPException

from app.auth import User, current_user

# shortcut: in-process counters, fine for one worker container; move to Postgres/Redis if we scale out.
_calls: dict[tuple[str, str], deque[float]] = defaultdict(deque)


def rate_limited(name: str, per_min: int):
    def dep(user: User = Depends(current_user)) -> User:
        q, now = _calls[(name, user.id)], time.monotonic()
        while q and now - q[0] > 60:
            q.popleft()
        if len(q) >= per_min:
            raise HTTPException(429, "Too many requests; try again in a minute.", headers={"Retry-After": "60"})
        q.append(now)
        return user

    return dep
