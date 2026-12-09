import pytest

from app.jobs.runner import JobRunner

pytestmark = pytest.mark.db
KEY = "test-runner:"


@pytest.fixture
async def pool(db_pool):
    await db_pool.execute("delete from public.jobs where idempotency_key like $1", KEY + "%")
    yield db_pool
    await db_pool.execute("delete from public.jobs where idempotency_key like $1", KEY + "%")


async def enqueue(pool, name: str, payload: dict, max_attempts: int = 5) -> int:
    return await pool.fetchval(
        "insert into public.jobs (type, payload, idempotency_key, max_attempts) "
        "values ('push_receipts', $1, $2, $3) returning id",
        payload,
        KEY + name,
        max_attempts,
    )


async def job(pool, jid):
    return await pool.fetchrow(
        "select status, attempts, last_error, run_after > now() as deferred from public.jobs where id=$1", jid
    )


async def test_success_retry_and_dead(pool):
    seen = []

    async def handler(_pool, j):
        seen.append(j["payload"]["n"])
        if j["payload"].get("fail"):
            raise RuntimeError("boom")

    ok = await enqueue(pool, "ok", {"n": 1})
    retry = await enqueue(pool, "retry", {"n": 2, "fail": True})
    dead = await enqueue(pool, "dead", {"n": 3, "fail": True}, max_attempts=1)

    runner = JobRunner(pool, {"push_receipts": handler})
    assert await runner.drain() == 3  # retry is deferred by backoff, so one round only
    assert sorted(seen) == [1, 2, 3]

    r = await job(pool, ok)
    assert r["status"] == "done" and r["attempts"] == 1
    r = await job(pool, retry)
    assert r["status"] == "queued" and r["attempts"] == 1 and r["deferred"] and "boom" in r["last_error"]
    r = await job(pool, dead)
    assert r["status"] == "dead" and "boom" in r["last_error"]


async def test_unhandled_types_stay_queued(pool):
    jid = await enqueue(pool, "unhandled", {"n": 1})
    runner = JobRunner(pool, {})
    assert await runner.drain() == 0
    assert (await job(pool, jid))["status"] == "queued"


async def test_requeue_stale_only_touches_old_running_jobs(pool):
    old = await pool.fetchval(
        "insert into public.jobs (type, idempotency_key, status, updated_at) "
        "values ('push_receipts', $1, 'running', now() - interval '6 minutes') returning id",
        KEY + "stale",
    )
    fresh = await pool.fetchval(
        "insert into public.jobs (type, idempotency_key, status) values ('push_receipts', $1, 'running') returning id",
        KEY + "fresh",
    )
    await JobRunner(pool, {}).requeue_stale()
    assert (await job(pool, old))["status"] == "queued"
    assert (await job(pool, fresh))["status"] == "running"
