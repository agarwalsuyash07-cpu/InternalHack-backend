"""Demo controls (X-Admin-Secret): fake delays/statuses, run a monitor cycle now, restore the seed state."""

from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from app.auth import require_admin
from app.config import get_settings
from app.db import get_pool
from app.services.travel_monitor import run_cycle
from scripts.seed import reset_and_seed

router = APIRouter(prefix="/demo", tags=["demo"], dependencies=[Depends(require_admin)])


class DelayIn(BaseModel):
    travel_type: Literal["train", "flight"]
    travel_no: str = Field(min_length=2, max_length=10)
    travel_date: date
    delay_min: int = Field(ge=-60, le=1440)
    status_text: Literal["running", "departed", "arrived", "cancelled", "down"] = "running"


@router.post("/inject-delay")
async def inject_delay(body: DelayIn) -> dict:
    await get_pool().execute(
        "insert into public.mock_travel_status (travel_type, travel_no, travel_date, delay_min, status_text) "
        "values ($1, $2, $3, $4, $5) on conflict (travel_type, travel_no, travel_date) do update set "
        "delay_min = excluded.delay_min, status_text = excluded.status_text, updated_at = now()",
        body.travel_type,
        body.travel_no.strip().upper(),
        body.travel_date,
        body.delay_min,
        body.status_text,
    )
    return {"ok": True}


class StatusIn(BaseModel):
    travel_type: Literal["train", "flight"]
    travel_no: str = Field(min_length=2, max_length=10)
    travel_date: date
    status_text: Literal["running", "departed", "arrived", "cancelled", "down"]


@router.post("/set-status")
async def set_status(body: StatusIn) -> dict:
    """Change a demo item's status and keep its current delay."""
    await get_pool().execute(
        "insert into public.mock_travel_status (travel_type, travel_no, travel_date, delay_min, status_text) "
        "values ($1, $2, $3, 0, $4) on conflict (travel_type, travel_no, travel_date) do update set "
        "status_text = excluded.status_text, updated_at = now()",
        body.travel_type,
        body.travel_no.strip().upper(),
        body.travel_date,
        body.status_text,
    )
    return {"ok": True}


@router.post("/reset")
@router.post("/seed")
async def reset() -> dict:
    """Wipe seed users' trips/alerts, demo travel rows and queued jobs, then re-seed. Real users' trips are kept."""
    async with get_pool().acquire() as conn:
        return await reset_and_seed(conn)


@router.post("/tick-now")
async def tick_now(request: Request) -> dict:
    monitor = await run_cycle(get_pool(), force=True)
    # The background runner picks the new jobs up within seconds; drain inline only when it isn't running.
    jobs = 0 if get_settings().run_background else await request.app.state.runner.drain()
    return {"monitor": monitor, "jobs_processed": jobs}
