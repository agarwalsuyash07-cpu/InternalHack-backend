"""SKIP LOCKED job consumer with exponential backoff, dead-lettering and graceful shutdown."""

import asyncio
import logging
import time
from collections.abc import Awaitable, Callable

import asyncpg

from app.log import job_id

log = logging.getLogger("jobs")
Handler = Callable[[asyncpg.Pool, dict], Awaitable[None]]

CLAIM_SQL = """
update public.jobs set status = 'running', attempts = attempts + 1
where id in (
  select id from public.jobs
  where status = 'queued' and run_after <= now() and type = any($2::text[])
  order by created_at
  for update skip locked
  limit $1)
returning id, type, payload, attempts, max_attempts
"""


class JobRunner:
    def __init__(self, pool: asyncpg.Pool, handlers: dict[str, Handler], poll_s: float = 2.0, batch: int = 10):
        self.pool, self.handlers, self.poll_s, self.batch = pool, handlers, poll_s, batch
        self._stop = asyncio.Event()
        self._task: asyncio.Task | None = None

    async def requeue_stale(self) -> None:
        # Jobs left 'running' by a killed process (crash, or a deploy cutting a batch short) get another try.
        await self.pool.execute(
            "update public.jobs set status = 'queued' where status = 'running' and updated_at < now() - interval '5 minutes'"
        )

    async def run_one(self, job: asyncpg.Record) -> None:
        token = job_id.set(job["id"])
        try:
            await self.handlers[job["type"]](self.pool, dict(job))
            await self.pool.execute("update public.jobs set status = 'done', last_error = null where id = $1", job["id"])
            log.info("job done", extra={"data": {"type": job["type"]}})
        except Exception as e:  # noqa: BLE001 - any handler failure is retried
            err = f"{type(e).__name__}: {e}"[:2000]
            if job["attempts"] >= job["max_attempts"]:
                await self.pool.execute("update public.jobs set status = 'dead', last_error = $2 where id = $1", job["id"], err)
                log.error("job dead", extra={"data": {"type": job["type"], "error": err.splitlines()[0]}})
            else:
                await self.pool.execute(
                    "update public.jobs set status = 'queued', last_error = $2, "
                    "run_after = now() + make_interval(secs => power(2, $3::int) * 10) where id = $1",
                    job["id"],
                    err,
                    job["attempts"],
                )
                log.warning("job failed, retrying", extra={"data": {"type": job["type"], "error": err.splitlines()[0]}})
        finally:
            job_id.reset(token)

    async def run_once(self) -> int:
        jobs = await self.pool.fetch(CLAIM_SQL, self.batch, list(self.handlers))
        await asyncio.gather(*(self.run_one(j) for j in jobs))
        return len(jobs)

    async def drain(self, max_rounds: int = 50) -> int:
        """Run until no due jobs remain (tests, /demo/tick-now)."""
        total = 0
        for _ in range(max_rounds):
            if not (n := await self.run_once()):
                break
            total += n
        return total

    async def _loop(self) -> None:
        last_requeue = 0.0
        while not self._stop.is_set():
            try:
                if time.monotonic() - last_requeue > 60:  # periodic, not just at boot: the old container may still be draining
                    await self.requeue_stale()
                    last_requeue = time.monotonic()
                n = await self.run_once()
            except Exception:  # noqa: BLE001 - DB blips must not kill the loop
                log.exception("job loop error")
                n = 0
            if n == 0:
                try:
                    await asyncio.wait_for(self._stop.wait(), timeout=self.poll_s)
                except TimeoutError:
                    pass

    def start(self) -> None:
        self._task = asyncio.create_task(self._loop())

    async def stop(self) -> None:
        # In-flight batch finishes; no new batch is claimed.
        self._stop.set()
        if self._task:
            await self._task
