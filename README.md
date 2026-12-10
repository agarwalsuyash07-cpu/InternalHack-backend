# RideShare VIT (TROVIO)

Cab sharing for VIT Vellore students. Find people going to the same station or airport, split the fare fairly, and
let the backend re-plan a trip on its own when a train or flight runs late.

- **Supabase** (Postgres, Auth, Realtime, RLS): the app talks to it directly. Google sign-in, `@vitstudent.ac.in` only.
- **Worker** (FastAPI, one container on Railway): job queue, travel monitor, trip agent, notifier (alerts + Expo push),
  fair-fare engine, and the `/search`, `/estimate` and `/parse-trip` endpoints.

- **App** (Expo, iPhone and Android): in [frontend/](frontend/README.md), built screen by screen from the Figma file.

**Status (2026-12-11):** the backend is built, tested and live on prod. Every app screen in the Figma file is built;
Trip Details, Host a trip, My Trips, Alerts and Settle Up still need a check on real phones. Open items: [docs/remaining-work.md](docs/remaining-work.md).

## Docs

| | |
|---|---|
| [docs/architecture.md](docs/architecture.md) | How it works: data model, jobs, travel monitor, trip agent, notifier, fares, LLM |
| [docs/frontend-contract.md](docs/frontend-contract.md) | For the app: auth, tables, RPCs, Realtime, endpoints, errors |
| [docs/operations.md](docs/operations.md) | Environments, env vars, secrets, deploy, health, runbooks, demo-data cleanup |
| [docs/demo.md](docs/demo.md) | Running the demo |
| [docs/decisions.md](docs/decisions.md) | Why it's built this way, and known limits |
| [docs/remaining-work.md](docs/remaining-work.md) | What's still open |

## Quick start (local)

Needs Docker Desktop, Node (for `npx supabase`) and [uv](https://docs.astral.sh/uv/).

```bash
npx supabase start                    # local Postgres :44322, API :44321, Studio :44323; applies migrations
cd backend
uv sync
uv run python -m scripts.seed         # demo data: 40 students, 30 trips over the next 3 days, tariffs, fares
ADMIN_SECRET=dev uv run uvicorn app.main:app --port 8000   # http://127.0.0.1:8000/docs
```

Without a `backend/.env`, the defaults point at the local stack with every external provider mocked.

## Tests

```bash
cd backend
uv run ruff check . && uv run ruff format --check .
uv run pytest -q
```

Unit tests always run; database tests (RLS, job runner, end-to-end scenarios) need the local stack and skip without it.
The scenario tests wipe local trips, jobs and fares, so re-run `uv run python -m scripts.seed` afterwards. CI runs all
of it against a fresh local Supabase on every push.

## Repository layout

```
supabase/migrations/   schema, RLS, RPCs, job triggers, auth hook, config + Realtime
supabase/config.jsonc  local stack config (ports 443xx)
backend/app/           api/ agent/ clients/ jobs/ services/ templates/
backend/scripts/       seed.py (demo data), demo.py (end-to-end demo against a worker)
backend/tests/         unit/ rls/ db/ scenarios/
frontend/              the Expo app (own README)
types/database.ts      generated Supabase types for the app
docs/                  everything above, in depth
```
