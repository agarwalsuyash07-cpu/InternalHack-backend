import time

from fastapi import APIRouter
from fastapi.responses import JSONResponse

from app.db import get_pool

router = APIRouter(tags=["health"])
STATE: dict = {"last_monitor_run": None}  # set by the travel monitor
DEEP_TTL_S = 10  # public endpoint: one set of queries per 10 s however often it is asked
_deep: tuple[float, dict] | None = None


@router.get("/health")
async def health() -> dict:
    return {"ok": True}


@router.get("/health/deep")
async def health_deep():
    global _deep
    if _deep and time.monotonic() - _deep[0] < DEEP_TTL_S:
        return _deep[1]
    try:
        async with get_pool().acquire() as conn:
            q = await conn.fetchrow(
                "select count(*) filter (where status = 'queued') as queued, "
                "count(*) filter (where status = 'dead') as dead, "
                "extract(epoch from now() - min(created_at) filter (where status = 'queued' and run_after <= now()))::int "
                "as oldest_due_s from public.jobs"
            )
            usage = await conn.fetch("select provider, calls from public.api_usage where day = current_date")
    except Exception as e:  # noqa: BLE001 - report, don't crash the probe
        return JSONResponse({"ok": False, "db": False, "error": type(e).__name__}, status_code=503)
    out = {
        "ok": True,
        "db": True,
        "queue_depth": q["queued"],
        "dead_jobs": q["dead"],
        "oldest_due_job_age_s": q["oldest_due_s"],
        "last_monitor_run": STATE["last_monitor_run"],
        "api_usage_today": {r["provider"]: r["calls"] for r in usage},
    }
    _deep = (time.monotonic(), out)
    return out
