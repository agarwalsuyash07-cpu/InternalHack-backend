# Demo

The story: students share cabs to and from Katpadi, Chennai and Bengaluru. A train runs late, and the backend re-plans
the trip on its own: it moves the pickup, tells everyone once, moves a member who can no longer make it to another
trip (or tells them to host one), and after the ride splits the fare and learns from it.

## Before you start

- Worker: https://worker-production-c8f11d96.up.railway.app (`/health/deep` should show `queue_depth` 0).
- `ADMIN_SECRET` = `WORKER_ADMIN_SECRET` from the root `.env.supabase`.
- For the script, the prod `DATABASE_URL` (pooler URL, see [operations.md](operations.md)).
- Demo data: 40 students, 30 trips over the next 3 days (VIT↔MAA/KPD/MAS/BLR), 60 paid fares, tariffs, and demo
  status rows for every seeded train/flight. Demo rows always beat the real APIs and cost no quota.

## Scripted run (about 4 minutes on prod)

```bash
cd backend
WORKER_URL=https://worker-production-c8f11d96.up.railway.app \
ADMIN_SECRET=... DATABASE_URL=... \
uv run python -m scripts.demo
```

1. **Reset** the demo data and wait for the worker to plan every trip (about 2 minutes on prod).
2. **40-minute delay** on the first `from_hub` train trip: prints the agent's steps and the alerts, e.g.
   `recompute_schedule  pickup 10:35 → 11:15`, `rematch_members  Sneha → trip b0c1605b`, and
   `alert: Pickup moved to 11:15: Train 12607 delayed 40 min → pickup moved 10:35 → 11:15.`
3. **4-hour delay** on the same train: the late member can't be helped by waiting, no other trip fits, so they get
   "Host a new KPD → VIT trip instead?" and the host is told.
4. **Settle-up**: a trip is moved past its end, the worker moves it to `awaiting_settlement`, the host enters ₹1450, and
   it splits ₹484 / ₹483 / ₹483 (remainder to the host) and becomes a new fare data point for the route.

## Driving it by hand

All endpoints need `X-Admin-Secret`.

```bash
W=https://worker-production-c8f11d96.up.railway.app; H="X-Admin-Secret: $ADMIN_SECRET"

# Delay a train (or flight). travel_date is the train's date; status_text optional.
curl -X POST $W/demo/inject-delay -H "$H" -H 'content-type: application/json' \
  -d '{"travel_type":"train","travel_no":"12607","travel_date":"2026-12-10","delay_min":45}'

# Change status only: running | departed | arrived | cancelled | down (down = provider outage)
curl -X POST $W/demo/set-status -H "$H" -H 'content-type: application/json' \
  -d '{"travel_type":"train","travel_no":"12607","travel_date":"2026-12-10","status_text":"cancelled"}'

# Run the monitor now (ignores the polling schedule); the worker handles the resulting jobs within seconds
curl -X POST $W/demo/tick-now -H "$H"

# Back to the seed state (same as /demo/seed). Takes ~2 minutes to settle on prod.
curl -X POST $W/demo/reset -H "$H"
```

Pick a train that has a trip with several members:

```sql
select m.travel_no, m.travel_date, t.route_key, t.direction, t.leave_at, count(*) over (partition by t.id) as riders
from public.trip_members m join public.trips t on t.id = m.trip_id
where m.travel_type = 'train' and m.status = 'approved' and t.status in ('open', 'full')
order by t.date, t.window_start;
```

Good moments to show:

| Inject | What happens |
|---|---|
| +35 to +45 min | Pickup or leave time moves; every rider gets one `schedule_change` alert; someone whose window no longer fits is moved to another trip. |
| +180 to +240 min | The late member is regrouped (`needs_regroup` + request on another trip) or told to host; host alerted. |
| `cancelled` | Same as a hopeless delay for that member. |
| `down` | Status goes `unknown`, nothing is rescheduled (the system never guesses). |
| delay back to 0 | Time moves back; "back on time" reason. |

## Showing it in the app

- **Alerts** arrive through Realtime (`alerts`, filter `user_id`) and as Expo pushes, once the app has registered the
  device with `register_push_token`.
- **The agent's reasoning**: `agent_events` for the trip, one row per step with a readable summary. Show it as a
  timeline under the trip.
- **Trip and members** update live (`trips`, `trip_members`); a moved member shows `needs_regroup`.
- **Fair fare**: `/estimate` and the trip card show the range, its basis (`paid_fares`, `tariff`, `distance`) and
  per-head; after a settle-up, other trips on that route update.
- **`/parse-trip`**: type "VIT to Chennai airport tomorrow, flight 6E 5123 at 6:30pm, 2 bags" and the form fills in
  (Gemini, about 4 s).

## Caveats

- `/demo/reset` clears every queued job, all demo travel rows and status events, and re-creates the seed trips; real
  users' trips stay. Remove the demo data before real use ([operations.md](operations.md#removing-the-demo-data-before-real-use)).
- If the host's own train is the late one, the trip follows the host and the others are moved instead.
- Right after a deploy, jobs can take up to 5 minutes to resume if the old container was cut off mid-batch.
