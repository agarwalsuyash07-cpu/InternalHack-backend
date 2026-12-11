# Architecture

## Components

```
Expo app ──RLS/RPC/Realtime──► Supabase (Postgres, Auth, Realtime) ──triggers──► public.jobs
    │                                                                              │ SKIP LOCKED
    └──HTTPS + user JWT──► Worker (FastAPI, one container on Railway)              ▼
                             /search /estimate /watches        job runner ──► handlers
                             /health /health/deep /demo/*        ├─ trip agent  ──► trips, trip_members, trip_state, agent_events
                             APScheduler, every 5 min:           ├─ notifier    ──► alerts + Expo push
                               travel monitor ──► status_events  └─ fares       ──► trips.fare_*
                                              └─► travel_status_changed / trip_tick jobs
```

- **The app talks to Supabase directly.** Reads go through RLS (default deny on every table). Every state change is a
  `security definer` RPC with a fixed `search_path` and a clear error code (`TRIP_FULL`, `NOT_HOST`, ...). Realtime
  pushes changes to `trips`, `trip_members`, `alerts`, `agent_events` and `settlements`.
- **The worker** holds the only privileged credential (`DATABASE_URL`, the Postgres role, which bypasses RLS). It runs
  the job runner and the travel monitor in the same process as the HTTP API.
- **Auth**: Google sign-in through Supabase; a `before-user-created` hook rejects anything that isn't
  `@vitstudent.ac.in`, and a trigger creates the `profiles` row. The worker verifies user JWTs (ES256) against
  `{SUPABASE_URL}/auth/v1/.well-known/jwks.json`, cached for 10 min, checking `aud=authenticated` and the issuer.

Code map: `backend/app/api` (routes), `agent` (state machine), `services` (pure logic + monitor + notifier), `clients`
(external APIs, Real + Mock each), `jobs` (runner + handler table), `templates/messages.py` (alert text).

## Data model (`supabase/migrations/20261208000001_schema.sql`)

| Table | Holds |
|---|---|
| `profiles` | One row per user (`auth.users`): name, gender, gender preference, phone, UPI id. `public_profiles` view hides phone/UPI. |
| `push_tokens` | Expo push tokens per user (a user can have several devices). |
| `places` | Known hubs and campus with a `cluster_key` (VIT, KPD, MAA, MAS, BLR, SBC) and a radius. |
| `trips` | A ride: route (`route_key` like `VIT->MAA`), direction (`to_hub` / `from_hub`), window, vehicle, capacity, status, `leave_at` (leave time or pickup time), route estimate, stored fare range. |
| `trip_members` | Host and members with status, seats, bags, their own window and train/flight (`travel_no`, `scheduled_time`, `latest_delay_min`, `travel_status`). |
| `status_events` | Every travel status fetch (or failure, as `unknown`), with provider and raw reply. |
| `api_usage` | Calls per provider per day, for the quota guard. |
| `tariffs`, `fare_reports` | Prices per route/vehicle, and fares students actually paid (settle-up). |
| `settlements` | One row per member after settle-up: amount and `pending → marked_paid → confirmed`. |
| `alerts` | In-app notifications with a unique `dedupe_key`. |
| `agent_events`, `trip_state` | One row per agent step with a human summary; the latest checkpointed agent state per trip (versioned). |
| `jobs` | The work queue (see below). |
| `mock_travel_status` | Demo/mock train and flight status, edited by `/demo/*`. |
| `app_config` | Tunables (buffers, polling, budgets, fare markup, ...) as JSON. |

Trip status: `open ↔ full → (confirmed) → awaiting_settlement → settled`, or `cancelled`. Member status: `pending →
approved | declined`, `left`, `removed`, `needs_regroup` (set by the agent when the trip can't wait for them).

## Jobs (`backend/app/jobs`)

The runner claims due jobs with `FOR UPDATE SKIP LOCKED` (batch 10, polls every 2 s), runs them concurrently, marks them
`done`, or schedules a retry at `now + 2^attempts × 10 s`; after `max_attempts` (5) the job is `dead`. Every minute it
requeues jobs left `running` for over 5 minutes by a killed container. Job types without a handler stay queued.

| Type | Enqueued by | Idempotency key | Handler |
|---|---|---|---|
| `trip_created` | trigger on `trips` insert | `trip_created:<trip>` | agent, then merge suggestion (`private.propose_merges`) and route-watch alerts (`notify_watchers`) |
| `join_requested` | trigger on member insert (role member) | `join_requested:<member>:<created ms>` | agent, only if auto-approved |
| `member_changed` | trigger on member status/seats/bags/window change | `member_changed:<member>:<status>:<updated ms>` | agent, except pending → declined/left |
| `travel_status_changed` | travel monitor | `travel_status_changed:<trip>:<no>:<date>:<delay>:<status>` | agent |
| `trip_tick` | travel monitor, after the trip should have ended | `trip_tick:<trip>` | agent (close trip) |
| `fare_reported` | trigger on `fare_reports` insert | `fare_reported:<report>` | recompute fares of open/full trips on that route |
| `notify` | `private.notify(...)` from RPCs and the agent | `notify:<type>:<event key>` | notifier |
| `push_receipts` | notifier, 15 min after a send | `push_receipts:<notify job>` | check Expo receipts |

Re-running any job is safe: duplicate keys are ignored on insert, alerts dedupe per user, and the agent records which
job ids it already completed (in `trip_state`) and skips a replay.

## Travel monitor (`services/travel_monitor.py`, `services/polling.py`)

Runs every 5 minutes (and on `/demo/tick-now`).

1. Collect approved members with a train/flight on active trips. Group by `(type, number, date)`: **one fetch per item
   per cycle**, soonest first, so scarce quota goes to the closest trains.
2. Poll only when due, around the member's expected time (scheduled + current delay): nothing until 6 h before,
   every 30 min from 6 h to 2 h, every 10 min in the last 2 h. `to_hub` members are watched until departure;
   `from_hub` members until arrival + 30 min. Stop on `departed` (to_hub), `arrived` or `cancelled`.
3. Provider chain: demo row (if any) → RailRadar for trains; demo row → Aviationstack for flights (only if its key is set). Each real
   provider first takes a call from its daily budget (`api_usage`, atomic). 429/5xx puts the provider on a 10-minute
   cooldown. "Not found" stops the chain.
4. Success: store a `status_events` row, update each member's delay and status, and enqueue `travel_status_changed`
   when the delay moved by ≥ 10 min (`delay_change_threshold_min`) or the trip was cancelled.
5. Failure (quota, outage, not found): store an `unknown` event, mark members `unknown`, **change nothing else**.
6. Enqueue `trip_tick` for active trips past `leave_at + duration + 60 min`.

## Trip agent (`app/agent`)

Plain Python state machine over a Pydantic `TripState`. All branching is in `router.py`:

```
load_state ─┬─ trip gone / inactive / replayed job ──────────────────────────────► log_and_persist
            ├─ trip_tick ─► close_trip ─► apply_changes ─► notify ─► log_and_persist
            └─► refresh_estimates ─► recompute_schedule ─► check_feasibility
                  ├─ everyone fits ───────────────────────────────► recompute_fares
                  └─ someone can't ─► try_reschedule ─┬─ only the host ─► recompute_fares
                                                      └─► rematch_members ─► recompute_fares
                recompute_fares ─► compose_messages ─► apply_changes ─► notify ─► log_and_persist
```

- One run per trip at a time (`pg_advisory_xact_lock`), all in one transaction. After every step the state is
  checkpointed to `trip_state` (optimistic `version` check) and an `agent_events` row records a human summary such as
  `pickup 10:35 → 11:15`.
- **Schedule maths** (`services/scheduler_math.py`, buffers in `app_config.buffers`):
  - `to_hub`: each member's deadline at the hub = scheduled + delay − 120 min (flight) / 30 min (train). Leave
    time = earliest deadline − drive time − 15 min slack, and never after the window end of a member without travel. A
    member whose window doesn't contain the leave time doesn't fit.
  - `from_hub`: each member is ready at scheduled + delay + 30 min (flight) / 15 min (train); members without travel
    are ready at their window start. Pickup = latest ready time, inside every window. Members with travel may wait at most
    60 min.
  - If nobody on the trip has a ticket, both directions use the middle of the host's window.
  - Members who don't fit are dropped one at a time (the one pulling the time furthest) until the rest fit.
  - **The trip follows its host**: if the host is the one who doesn't fit, the time is set for the host and the others
    are checked against that.
- **Rematch**: for each member who can't make it, run the same matcher as `/search` for their ideal time (±60 min).
  Found: they become `needs_regroup` here and a `pending` request (or `approved` if that trip auto-approves) on the new
  trip. Not found: they're told to host their own trip. The host is told either way; nobody is removed silently.
- **Messages**: a time change alerts every remaining member once (`schedule_change`, keyed by the new time). A delay
  that changes nothing alerts only that member (`delay`). A member leaving sends the new per-head fare to the others.
  `trip_tick` moves the trip to `awaiting_settlement` (or `completed` if the host rode alone) and asks the host for the
  fare.

## Notifier (`services/notifier.py`, `templates/messages.py`)

For each `notify` job: render the template (times in IST), insert one `alerts` row per user with dedupe key
`<type>:<trip>:<user>:<event key>`, and push only for rows that were actually new. Pushes go to every device of the user
in batches of 100 with `data = {type, trip_id, alert_id}`. Tokens reported `DeviceNotRegistered` are deleted, from
tickets immediately and from receipts after 15 minutes. A push failure never fails the job: the alert row is what counts.

## Fares (`services/fares.py`)

Bucket = (route, vehicle, daypart, daytype). In order:

1. ≥ 5 paid fares in the bucket → p25–p75 (`paid_fares`).
2. ≥ 5 paid fares for the route + vehicle at any time → p25–p75 (`paid_fares`).
3. Tariffs for the route + vehicle → cheapest to dearest (`tariff`).
4. Distance × per-km rate for the vehicle (`distance`).

Tariffs are whole-cab prices students see, entered by hand on 2026-12-11 (`20261211000003_student_fares.sql`).
Operators' published rates came out too low. `tariffs.source_note` says which rows were given and which were scaled
(every Innova, and the SUV to Katpadi). `tariff_markup` can widen steps 3 and 4; it's [1.0, 1.0]. No ride app has a price API we can use: Uber's needs approval and
its terms ban aggregating prices; Ola's needs a partner token.

Per head = range ÷ heads, rounded up to ₹10. The range is stored on the trip when it's created, when members change,
and when a new fare report arrives for the route. Settle-up splits the real total equally to the rupee (remainder to
the host) or by a custom split that must list every approved member and add up exactly; the total also becomes a new
fare report.

## Matching (`services/matcher.py`)

A trip is a candidate if it's open, same date, same destination cluster, starts within 2 km of you (or in your origin
cluster), its window overlaps your time ± flex, it has room for your seats and bags, and gender preferences hold both
ways (yours, the host's, and every approved member's). Ranking, lower first: minutes between your time and the trip's
leave time (or window middle) + 0.5 per 100 m between pickup points; top 20. The SQL
mirror `private.gender_compatible` enforces the same rule in `request_join`.

## Rate limits

| What | Limit | Where it lives |
|---|---|---|
| `/search` | 60/min per user | memory (`app/ratelimit.py`) |
| `/estimate` | 60/min and 200/day per user | memory |
| `/watches` | 20/min per user, 10 active | memory, table |
| `/health/deep` | one set of queries per 10 s | memory |
| Hosting, joining, registering a phone | 10, 20 and 20 an hour per user (`app_config.rate_limits`) | triggers + `private.rate_limits` |
| TomTom | 600/day (`api_budgets.tomtom`), 5/s, 24 h cache, 1 min rest after an outage | `api_usage`, memory |
| RailRadar, Aviationstack | 3/day each, 10 min rest after an outage | `api_usage`, memory |
| Expo push | 500 notifications/s | memory |

Over an HTTP limit: `429` with the seconds to wait in `Retry-After`. Over a database limit: `RATE_LIMITED`. Over a
TomTom limit nothing fails: the estimate is the straight-line one, marked `approximate`. Limits are per user, not per
IP address, because a whole campus can share one. Reads and profile edits the app sends straight to Supabase have no
limit of ours.
