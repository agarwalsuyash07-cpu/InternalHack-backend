"""End-to-end demo against a running worker: reset -> delay reschedule -> long-delay regroup -> settle-up.

Env: WORKER_URL, ADMIN_SECRET, DATABASE_URL (reads results, plays the host for settle-up).
Run: uv run python -m scripts.demo
"""

import asyncio
import json
import os
import time

import asyncpg
import httpx

from app.db import _init_conn

W = os.environ.get("WORKER_URL", "http://127.0.0.1:8000")
H = {"x-admin-secret": os.environ.get("ADMIN_SECRET", "")}


async def wait_for(c: asyncpg.Connection, sql: str, *args, limit_s: float = 90):
    end = time.monotonic() + limit_s
    while time.monotonic() < end:
        if v := await c.fetchval(sql, *args):
            return v
        await asyncio.sleep(2)
    raise TimeoutError(sql)


async def show_run(c: asyncpg.Connection, trip, since) -> None:
    run = await c.fetchval(  # the run that decided something, not the follow-up no-op runs it triggered
        "select run_id from public.agent_events where trip_id = $1 and step = 'compose_messages' "
        "and summary <> 'no messages' order by id desc limit 1",
        trip,
    )
    for e in await c.fetch("select step, summary from public.agent_events where run_id = $1 order by id", run):
        print(f"   {e['step']:<18} {e['summary']}")
    await asyncio.sleep(3)  # notify jobs run right after the agent
    for a in await c.fetch("select title, body from public.alerts where created_at > $1 order by created_at", since):
        print(f"   alert: {a['title']}: {a['body']}")


async def main() -> None:
    c = await asyncpg.connect(os.environ["DATABASE_URL"], statement_cache_size=0)
    await _init_conn(c)
    async with httpx.AsyncClient(base_url=W, headers=H, timeout=120) as x:

        async def post(path, body=None):
            r = await x.post(path, json=body)
            r.raise_for_status()
            return r.json()

        print("1. reset demo data:", await post("/demo/reset"))
        await post("/demo/tick-now")
        print("   waiting for the worker to process the fresh trips...")
        await wait_for(
            c, "select count(*) = 0 from public.jobs where status in ('queued', 'running') and run_after <= now()", limit_s=600
        )

        t = await c.fetchrow(
            """select t.id, t.leave_at, m.travel_no, m.travel_date from public.trips t
               join public.trip_members m on m.trip_id = t.id and m.status = 'approved' and m.travel_type = 'train'
               where t.direction = 'from_hub' and t.status in ('open', 'full')
                 and (select count(*) from public.trip_members x where x.trip_id = t.id and x.status = 'approved') >= 2
               order by t.date, t.window_start limit 1"""
        )
        item = {"travel_type": "train", "travel_no": t["travel_no"], "travel_date": str(t["travel_date"])}
        print(f"\n2. train {t['travel_no']} runs 40 min late (trip {str(t['id'])[:8]})")
        since = await c.fetchval("select now()")
        await post("/demo/inject-delay", {**item, "delay_min": 40})
        print("   monitor:", (await post("/demo/tick-now"))["monitor"])
        await wait_for(c, "select leave_at <> $2 from public.trips where id = $1", t["id"], t["leave_at"])
        await show_run(c, t["id"], since)

        print(f"\n3. train {t['travel_no']} now 4 h late: regroup")
        since = await c.fetchval("select now()")
        await post("/demo/inject-delay", {**item, "delay_min": 240})
        await post("/demo/tick-now")
        await wait_for(c, "select exists (select 1 from public.alerts where type = 'regroup' and created_at > $1)", since)
        await show_run(c, t["id"], since)

        s = await c.fetchrow(
            """select t.id, t.host_id from public.trips t where t.status in ('open', 'full') and t.id <> $1
                 and (select count(*) from public.trip_members x where x.trip_id = t.id and x.status = 'approved') >= 2
               order by t.date limit 1""",
            t["id"],
        )
        print(f"\n4. trip {str(s['id'])[:8]} ends: settle-up")
        await c.execute("update public.trips set leave_at = now() - interval '10 hours' where id = $1", s["id"])
        await post("/demo/tick-now")
        await wait_for(c, "select status = 'awaiting_settlement' from public.trips where id = $1", s["id"])
        claims = json.dumps({"sub": str(s["host_id"]), "role": "authenticated"})
        async with c.transaction():
            await c.execute("select set_config('request.jwt.claims', $1, true)", claims)
            await c.execute("set local role authenticated")
            await c.execute("select public.submit_settlement($1, 1450, 'maya')", s["id"])
        for r in await c.fetch(
            "select p.full_name, s.amount, s.status from public.settlements s join public.trip_members m on m.id = s.member_id "
            "join public.profiles p on p.id = m.user_id where s.trip_id = $1",
            s["id"],
        ):
            print(f"   {r['full_name']:<20} ₹{r['amount']:<6} {r['status']}")
        rep = await c.fetchrow("select route_key, amount, source from public.fare_reports where trip_id = $1", s["id"])
        print(f"   fare data point: {dict(rep)}")
    await c.close()


if __name__ == "__main__":
    asyncio.run(main())
