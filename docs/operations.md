# Operations

## Environments

| | Local | Production |
|---|---|---|
| Database / Auth | `npx supabase start`: Postgres `127.0.0.1:44322`, API `:44321`, Studio `:44323`, Mailpit `:44324` | Supabase project `reapdbdeyqavdupeqptv`, ap-south-1 (Mumbai) |
| Worker | `uv run uvicorn app.main:app --port 8000` | Railway project `rideshare-vit`, service `worker`, Singapore only: https://worker-production-c8f11d96.up.railway.app |
| Code | this repo | https://github.com/agarwalsuyash07-cpu/InternalHack-backend (private), CI on every push |

Local ports are 443xx because Windows reserves 53973–54372 (Supabase's default 543xx). On Windows, start Docker Desktop
first (`%LOCALAPPDATA%\Programs\DockerDesktop\Docker Desktop.exe`), then `npx supabase start`.

## Worker environment variables

Defaults in `backend/app/config.py` point at the local stack with every provider mocked; `backend/.env.example` lists them.

| Variable | Prod value | Purpose |
|---|---|---|
| `DATABASE_URL` | session pooler URL | `postgresql://postgres.<ref>:<pw>@aws-1-ap-south-1.pooler.supabase.com:5432/postgres`. Session mode keeps advisory locks; **never** port 6543. The direct `db.<ref>` host is IPv6-only. |
| `SUPABASE_URL` | `https://reapdbdeyqavdupeqptv.supabase.co` | JWT issuer + JWKS location. |
| `SUPABASE_JWT_SECRET` | unset | Only for legacy HS256 projects. |
| `ADMIN_SECRET` | set | `X-Admin-Secret` for `/demo/*`. |
| `TRAVEL_PROVIDER` | `real` | `real`: demo rows → RailRadar (trains) / Aviationstack → AeroDataBox → AeroAPI (flights). `mock`: demo rows only, on time otherwise. |
| `RAILRADAR_API_KEY` | set | Trains. |
| `AVIATIONSTACK_KEY` | set | Flights. Free plan 100 calls/month; daily budget `app_config.api_budgets.aviationstack` = 3. |
| `AERODATABOX_API_KEY`, `AEROAPI_KEY` | unset | Optional flight fallbacks; a provider without a key is skipped (status `unknown`). |
| `ROUTES_PROVIDER`, `TOMTOM_API_KEY` | `tomtom` + key (set on prod 2026-12-09); `mock` is the default | `tomtom` uses TomTom Routing (traffic-aware, free 2,500 calls/day, no card); without a key, or on any TomTom error, haversine × 1.3 at 45 km/h. |
| `PUSH_PROVIDER` | `real` | Expo push. `EXPO_ACCESS_TOKEN` only if Expo enhanced push security is on. |
| `LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL` | `gemini`, set, default `gemini-3.5-flash-lite` | `anthropic` also works (paid). `mock` = rule-based parser. |
| `LLM_REWRITE` | `false` (default) | Lets the LLM reword alert bodies (+~4 s per alert, uses free quota). |
| `LOG_LEVEL` | `INFO` | |
| `JOB_POLL_SECONDS`, `JOB_BATCH_SIZE`, `DB_POOL_MAX`, `RUN_BACKGROUND` | defaults (2, 10, 5, true) | `RUN_BACKGROUND=false` disables the runner and monitor (then `/demo/tick-now` drains inline). |

Tunables that change behaviour without a deploy live in `public.app_config`: `buffers`, `polling`, `api_budgets`,
`delay_change_threshold_min`, `trip_end_grace_min`, `origin_radius_m`, `min_bucket_fares`, `tariff_markup`,
`default_per_km`, `vacation_peak_dates`, `vehicle_capacities`. Update with SQL; the worker reads them on each run.

## Where the secrets are

Never commit them; `.gitignore` covers `.env` and `.env.*` (except `.env.example`).

| Secret | Kept in |
|---|---|
| Supabase DB password, project ref, worker admin secret | repo root `.env.supabase` (`SUPABASE_DB_PASSWORD`, `SUPABASE_PROJECT_REF`, `WORKER_ADMIN_SECRET`) |
| RailRadar key, Gemini key, Google OAuth client id/secret | `backend/.env` (`RAILRADAR_API_KEY`, `LLM_API_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`) |
| Worker runtime secrets | Railway service variables (`npx @railway/cli variables --service worker`) |
| Google OAuth client secret (live) | Supabase hosted auth config (Dashboard → Auth → Providers → Google) |

The app only ever gets the Supabase **publishable** key and the worker URL.

## Deploy

Run from the repo root unless noted. CI must be green first (lint + 123 tests against a fresh local Supabase).

```bash
# 1. Database migrations (only if supabase/migrations changed)
npx supabase db push --remote --yes
npx supabase gen types typescript --local > types/database.ts   # then send types/database.ts to the app

# 2. Worker
cd backend && npx @railway/cli up --ci --service worker

# 3. Check
curl -s https://worker-production-c8f11d96.up.railway.app/health/deep
```

- Set or change a Railway variable without echoing it:
  `printf '%s' "$VALUE" | npx @railway/cli variable set NAME --stdin --skip-deploys --service worker`, then deploy.
- Keep the worker in Singapore only: `npx @railway/cli scale southeast-asia=1 iad=0`.
- **Hosted auth settings** (Google provider, redirect URLs, the signup hook): never `config push` the repo's
  `supabase/config.jsonc` (it carries local-only values). Instead:
  `npx supabase config pull --remote=<ref> --workdir <scratch>`, edit there, `config diff`, `config push --workdir <scratch>`.
- A deploy can leave the old container's in-flight batch marked `running`; the new worker requeues it after 5 minutes.

## Health and monitoring

`GET /health` (liveness, Railway health check) and `GET /health/deep`:

```json
{"ok": true, "db": true, "queue_depth": 0, "dead_jobs": 0, "oldest_due_job_age_s": null,
 "last_monitor_run": "2026-12-09T08:15:55Z", "api_usage_today": {"railradar": 1}}
```

Healthy: `queue_depth` near 0 (prod drains about 1 job/s), `dead_jobs` 0, `last_monitor_run` under 5 minutes old.
Logs: `npx @railway/cli logs --service worker` (JSON; tokens, phones, emails and UPI ids are scrubbed).
Nothing pages you when the worker is down; point a free uptime pinger at `/health` if that matters.

## Runbooks

Connect to prod for these with the pooler `DATABASE_URL` (Supabase SQL editor works too).

**Jobs piling up (`queue_depth` growing).** Look at what's queued and why:

```sql
select type, status, count(*), max(attempts), left(max(last_error), 200)
from public.jobs where status <> 'done' group by 1, 2 order by 1, 2;
```

`running` rows older than 5 minutes are requeued automatically. If the worker is down, `npx @railway/cli logs` and redeploy.

**Dead jobs (`dead_jobs` > 0).** Read `last_error`, fix the cause, then retry them:

```sql
update public.jobs set status = 'queued', attempts = 0, run_after = now() where status = 'dead';
```

**No travel updates.** Check `last_monitor_run` and today's usage. Budget used up (`api_usage` at the
`app_config.api_budgets` value): members show `unknown` until midnight UTC, nothing is rescheduled. A demo row in
`mock_travel_status` overrides the real provider for that train/date; delete it to go back to real data.

**`/parse-trip` always 422 with "Couldn't read that".** The LLM call failed (key, free quota, or API change). Logs show
`gemini call failed` with the error type. The rule-based partial draft still comes back, so the app keeps working.

**Alerts but no pushes.** `push_tokens` has no rows for the user (the app must call `register_push_token`), or
`PUSH_PROVIDER` is not `real`. Expo errors are logged as `push send failed` / `push receipts`.

**Local `supabase start` fails.** Image pull errors for PostgREST: delete `supabase/.temp/rest-version`. Port errors:
another stack or a Windows reserved range; ports are set in `supabase/config.jsonc`.

## Removing the demo data before real use

The seed makes 40 fake users (UPI `demo.*@oksbi`, phones `+9190000…`), 30 trips, 60 fake fares and demo travel rows that
**override the real providers** for their trains. Real students would see these trips in search. `/demo/reset` re-creates
them, so remove them with SQL, in one transaction (tested locally on 2026-12-09; it keeps tariffs and real users):

```sql
begin;
create temp table demo_users on commit drop as
  select id from public.profiles where upi_id like 'demo.%@oksbi' and phone like '+9190000%';
delete from public.trips where host_id in (select id from demo_users);          -- cascades members, alerts, settlements
delete from public.trip_members where user_id in (select id from demo_users);   -- demo users on real trips
delete from public.fare_reports where source = 'seed' or created_by in (select id from demo_users);
delete from public.mock_travel_status;
delete from public.status_events;
delete from auth.users where id in (select id from demo_users);                 -- cascades profiles, tokens, alerts
commit;
```

Real students' requests on trips hosted by demo users go with those trips. After this, don't call `/demo/reset` or
`/demo/seed` on prod.
