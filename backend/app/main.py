import logging
import uuid
from contextlib import asynccontextmanager
from datetime import UTC, datetime

from apscheduler.schedulers.asyncio import AsyncIOScheduler
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware

from app.api import demo, estimate, health, parse_trip, search
from app.config import get_settings
from app.db import close_pool, init_pool
from app.jobs.handlers import HANDLERS
from app.jobs.runner import JobRunner
from app.log import request_id, setup_logging
from app.services.travel_monitor import run_cycle

log = logging.getLogger("app")


@asynccontextmanager
async def lifespan(app: FastAPI):
    s = get_settings()
    setup_logging(s.log_level)
    pool = await init_pool()
    app.state.runner = JobRunner(pool, HANDLERS, s.job_poll_seconds, s.job_batch_size)
    sched = AsyncIOScheduler(timezone="UTC")
    if s.run_background:
        app.state.runner.start()
        sched.add_job(
            _monitor, "interval", minutes=5, args=[pool], max_instances=1, coalesce=True, next_run_time=datetime.now(UTC)
        )
        sched.start()
    log.info("worker started", extra={"data": {"travel": s.travel_provider, "routes": s.routes_provider, "llm": s.llm_provider}})
    yield
    if sched.running:
        sched.shutdown(wait=False)
    await app.state.runner.stop()  # uvicorn handles SIGTERM -> lifespan shutdown; in-flight jobs finish
    await close_pool()


async def _monitor(pool) -> None:
    try:
        await run_cycle(pool)
    except Exception:  # noqa: BLE001 - next cycle retries
        log.exception("monitor cycle failed")


app = FastAPI(title="RideShare VIT worker", version="0.1.0", lifespan=lifespan)


@app.middleware("http")
async def add_request_id(request: Request, call_next):
    rid = request.headers.get("x-request-id") or uuid.uuid4().hex[:12]
    token = request_id.set(rid)
    try:
        response = await call_next(request)
    finally:
        request_id.reset(token)
    response.headers["x-request-id"] = rid
    return response


for r in (health.router, search.router, estimate.router, parse_trip.router, demo.router):
    app.include_router(r)

# The phone app needs no CORS; only the local Expo web build does. Localhost only: a shared tunnel domain
# (*.exp.direct) would let any Expo user's page call the worker with a signed-in user's token.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:8081"],
    allow_methods=["GET", "POST"],
    allow_headers=["authorization", "content-type", "x-admin-secret"],
)
