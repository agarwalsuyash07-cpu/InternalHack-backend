# Remaining work

State on 2026-12-09: the backend for milestones 1–5 is built, tested (107 tests, CI green) and deployed. What's left
needs the app, keys, or a decision. Hackathon submission: 2026-12-11.

## Acceptance checks still open

- [ ] **Push on a real phone** (milestone 3). Needs the app to call `register_push_token(p_token)` with the device's Expo
      push token. Then `/demo/inject-delay` + `/demo/tick-now` on a trip that user is on should buzz the phone.
      Prod has 0 push tokens today. Expo receipts and dead-token cleanup have only run against the mock.
- [ ] **`/parse-trip` on prod with a signed-in user.** Gemini works locally with the same key and the prod worker runs
      with `llm="gemini"`; the first call from the app confirms it end to end.
- [ ] **First live RailRadar call.** The key is set, but every train on prod belongs to a demo trip (demo rows skip the
      real API). The first real trip with a train number is the test; check `api_usage` and `status_events` after it.

## Keys and accounts (each feature has a working fallback today)

- [ ] **Google Routes** (`GOOGLE_MAPS_KEY` + `ROUTES_PROVIDER=real`): real distance and drive time instead of the
      straight-line estimate. Needs a Google Cloud project with billing and the Routes API enabled (~10k free calls/month).
- [ ] **AeroDataBox** via API.market (`AERODATABOX_API_KEY`): live flight status. Without it flights stay `unknown`.
- [ ] **AeroAPI** (FlightAware, `AEROAPI_KEY`), optional fallback for flights. Verify its field names after the first call.
- [ ] **Expo access token** (`EXPO_ACCESS_TOKEN`): only if Expo "enhanced push security" is turned on.

## Before real students use it

- [ ] **Remove the demo data on prod** after judging: 40 fake users, 30 fake trips, 60 fake fares and 25 demo travel rows
      (which override real train status). SQL in [operations.md](operations.md#removing-the-demo-data-before-real-use).
      Don't run `/demo/reset` on prod afterwards.
- [ ] **Google sign-in audience**: if the OAuth consent screen is "External / Testing", only listed test users can sign
      in. Publish it, or use "Internal" if the VIT Google Workspace allows it.
- [ ] **Redirect URLs for production builds**: Supabase allows `rideshare-vit://**` and `exp://**`. Add the production
      build's scheme if it differs.
- [ ] **Decide on `LLM_REWRITE`** (AI-reworded alerts): off now; on adds ~4 s per alert and uses free Gemini quota.
- [ ] **Confirm product rules** the demo exposed: the trip follows its host when the host is late; regrouped members
      get a pending request (not a seat) on the other trip.

## Repo and deploy

- [ ] Add the app developer (and teammates) as collaborators on the private GitHub repo.
- [ ] Optional: protect `main` (require CI to pass) and connect Railway to the repo so `main` deploys after CI.
      Today deploys are manual (`railway up` from a laptop).
- [ ] Optional: tag the hackathon version (`v1.0-hackathon`).
- [ ] Before GitHub drops Node 20 for actions: bump `actions/checkout`, `astral-sh/setup-uv` and
      `supabase/setup-cli` to versions that run on Node 24 (CI warns about this today).
- [ ] Before 2027-01-01: move `backend/railway.toml` to Railway's newer config format.
- [ ] Optional: an uptime pinger on `/health` so someone hears when the worker is down.

## Nice to have (known rough edges)

- [ ] When the host leaves and someone else becomes host, other members get two "left" alerts; send one.
- [ ] `/parse-trip` could also suggest the time window (it fills everything else).
- [ ] Throughput (~1 job/s): fewer round trips per agent run (e.g. batch the per-step checkpoint and event writes).
- [ ] Move rate limits, the route cache and provider cooldowns to Postgres if the worker ever runs more than one copy.

## Outside the backend

- [ ] **The Expo app**: Google sign-in, search, create trip (with `/parse-trip` prefill), requests, trip view with the
      agent timeline, alerts, settle-up with UPI links (`upi://pay?pa=<host upi>&am=<amount>&cu=INR`), Realtime
      subscriptions, push token registration. Everything it needs is in [frontend-contract.md](frontend-contract.md) and
      `types/database.ts`.
- [ ] **Rehearse the demo** with the app open: [demo.md](demo.md).
