# RideShare VIT: backend

Cab sharing for VIT Vellore students. Find people going to the same station or airport, split the fare fairly, and
let the backend re-plan a trip when a train or flight runs late.

- **Supabase**: Postgres, Auth (Google, `@vitstudent.ac.in` only), Realtime, RLS. The app talks to it directly.
- **Worker**: one FastAPI container on Railway. Runs the job queue, the travel monitor, the trip agent and the
  notifier, and serves a few HTTP endpoints. It is the only holder of the privileged DB connection.

The app-facing contract (tables, RPCs, Realtime channels, endpoints, error codes) is in
[`FRONTEND_CONTRACT.md`](FRONTEND_CONTRACT.md); generated DB types are in [`types/database.ts`](types/database.ts).

## How it fits together

```
Expo app ──RLS/RPC/Realtime──► Supabase Postgres ──triggers──► jobs table
    │                                                              │ SKIP LOCKED
    └──HTTPS (user JWT)──► worker: /search /estimate /parse-trip    ▼
                           job runner ─► trip agent ─► trips / trip_members / agent_events
                           travel monitor (every 5 min) ─► status_events ─► travel_status_changed
                           notifier ─► alerts + Expo push
```

- **Jobs**: DB triggers enqueue `trip_created`, `join_requested`, `member_changed`, `fare_reported` and `notify`.
  The worker adds `travel_status_changed`, `trip_tick` and `push_receipts`. Every job is idempotent; failures back off
  (2^n × 10 s) and go `dead` after `max_attempts`. Jobs orphaned by a killed container are requeued after 5 min.
- **Travel monitor**: adaptive polling (none until 6 h before, every 30 min, then every 10 min in the last 2 h),
  one fetch per train/flight per cycle, a daily budget per provider (`app_config.api_budgets`), and a fallback flight
  provider on 429/5xx. Missing data never reschedules anything; the member is marked `unknown`.
- **Trip agent** (`app/agent/`): `load_state → refresh_estimates → recompute_schedule → check_feasibility →
  try_reschedule → rematch_members → recompute_fares → compose_messages → apply_changes → notify → log_and_persist`.
  All branching lives in `router.py`. One run per trip at a time (advisory lock), one transaction, a checkpoint in
  `trip_state` and an `agent_events` row per step. A replayed job is detected and does nothing.
- **Fair fare**: paid fares for the route/vehicle/daypart (p25–p75, needs ≥5) → same route/vehicle → tariffs ×
  [1.0, 1.15] → distance × per-km. Per head rounds up to ₹10. Each settle-up becomes a new data point.
- **LLM** (only `/parse-trip` and the optional alert rewrite): Gemini free tier by default
  (`gemini-3.5-flash-lite`), Anthropic optional, and a rule-based parser when no key is set. Any LLM failure falls
  back to the template text, or to a partial draft (422) so the app shows its form.

## Repository layout

```
supabase/migrations/   schema, RLS, RPCs, job triggers, auth hook, config + Realtime
supabase/config.jsonc  local stack (ports 443xx: Windows reserves 543xx)
backend/app/           api/ agent/ clients/ jobs/ services/ templates/
backend/scripts/       seed.py (demo data), demo.py (end-to-end demo against a worker)
backend/tests/         unit/ rls/ db/ scenarios/
types/database.ts      generated Supabase types for the app
```

Every external client has a Real and a Mock implementation, chosen by env (`*_PROVIDER`).

## Run locally

Needs Docker Desktop, Node (for `npx supabase`), and [uv](https://docs.astral.sh/uv/).

```bash
npx supabase start                    # Postgres :44322, API :44321, Studio :44323; applies migrations
cd backend
uv sync
cp .env.example .env                  # then point DATABASE_URL/SUPABASE_URL at the local stack (see config.py defaults)
uv run python -m scripts.seed         # 40 profiles, 30 trips over the next 3 days, tariffs, 60 fares
ADMIN_SECRET=dev uv run uvicorn app.main:app --port 8000
```

With no `.env` at all, the defaults in `app/config.py` already point at the local stack with every provider mocked.
OpenAPI: http://127.0.0.1:8000/docs. Regenerate app types after a migration:
`npx supabase gen types typescript --local > types/database.ts`.

## Tests

```bash
cd backend
uv run ruff check . && uv run ruff format --check .
uv run pytest -q                      # unit tests always; DB tests skip if the local stack is down
```

- `unit/`: matcher, schedule maths, fares, polling, templates, travel parsers, trip parser, LLM adapter, log scrubbing.
- `rls/`: row-level security and RPC rules, run as real users. The signup-domain test needs `SUPABASE_ANON_KEY`.
- `db/`: job runner (retry, dead letter, stale requeue).
- `scenarios/`: the spec's end-to-end cases 1–10 with real triggers and the job runner. **They wipe local trips, jobs
  and fares**: run `uv run python -m scripts.seed` afterwards.

CI (`.github/workflows/ci.yml`) runs lint and the whole suite against a fresh local Supabase on every push and PR.

## Configuration (worker env)

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Supabase **session pooler** `:5432` (IPv4, keeps advisory locks). Never `:6543`. |
| `SUPABASE_URL` | Used to verify user JWTs through JWKS. `SUPABASE_JWT_SECRET` only for legacy HS256 projects. |
| `ADMIN_SECRET` | Header `X-Admin-Secret` for `/demo/*`. |
| `TRAVEL_PROVIDER` | `real` = RailRadar (`RAILRADAR_API_KEY`) + AeroDataBox / AeroAPI if their keys are set; `mock`. |
| `ROUTES_PROVIDER` | `real` = Google Routes (`GOOGLE_MAPS_KEY`); otherwise haversine × 1.3 at 45 km/h. |
| `PUSH_PROVIDER` | `real` = Expo push (`EXPO_ACCESS_TOKEN` only if enhanced security is on); `mock`. |
| `LLM_PROVIDER` | `gemini` (free key from https://aistudio.google.com), `anthropic`, or `mock`; with `LLM_API_KEY`, `LLM_MODEL`. |
| `LLM_REWRITE` | `true` lets the LLM reword alert bodies (≤140 chars, 8 s timeout, template fallback). |

Tunables (buffers, polling, budgets, fare markup, grace periods) live in the `app_config` table, not env.

## Deploy

```bash
npx supabase db push --remote --yes   # migrations to the linked hosted project
cd backend && npx @railway/cli up --ci --service worker
```

Railway builds `backend/Dockerfile` (Python 3.12, non-root), health-checks `/health`, and runs in Singapore.
`GET /health/deep` shows DB reachability, queue depth, the oldest due job, the last monitor run and today's API usage.
Hosted auth settings are changed with `supabase config pull/push --workdir <scratch dir>`, never by pushing the repo's
`config.jsonc` (it holds local-only auth values).

## Demo

```bash
cd backend
WORKER_URL=https://<worker> ADMIN_SECRET=... DATABASE_URL=... uv run python -m scripts.demo
```

It resets the demo data, delays a train by 40 min (the pickup moves and everyone is alerted), then by 4 h (a member
is moved to another trip or told to host one), then ends a trip and runs settle-up. Endpoints for driving it by hand:
`POST /demo/inject-delay`, `/demo/set-status`, `/demo/tick-now`, `/demo/reset` (`/demo/seed` is the same).
Demo rows win over real providers and cost no API quota. `/demo/reset` keeps real users' trips but clears every
queued job, demo travel row and status event.

## Security notes

- RLS is on for every table with default deny; all state changes go through `security definer` RPCs with a fixed
  `search_path`. Phones and UPI IDs are visible only to approved co-members (`get_member_contacts`).
- Logs are JSON and never include tokens, phones, emails or UPI IDs; a scrubber strips them if one slips in.
- Rate limits per user: `/parse-trip` 10/min, `/search` and `/estimate` 60/min.
- The free Gemini tier may use prompts to improve Google's products; only trip-request text and alert text are sent.

## Known limits

- One worker container: rate limits, the route cache and provider cooldowns are in memory.
- RailRadar's free tier (100 calls/month) allows ~3 calls a day; the closest trains get them first.
- AeroAPI and parts of the RailRadar/AeroDataBox response shapes are marked `TODO(verify)` with docs links.
- Prod processes about one job per second (Singapore worker ↔ Mumbai database).
