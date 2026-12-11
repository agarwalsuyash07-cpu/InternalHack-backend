# Remaining work

State on 2026-12-09: the backend for milestones 1–5 is built, tested (123 passed, 1 skipped) and deployed; prod
`/health` is OK. TomTom routes and Aviationstack flights went live on prod on 2026-12-09, with the `remove_member` /
`unregister_push_token` RPCs. What's left needs the app, keys, or a decision. Hackathon submission: 2026-12-11.

2026-12-10: trip merge suggestions, route watches, 1-tap host transfer and live day counts are built and tested locally
(138 passed, 1 skipped) and live on prod (migration `20261210000001_merge_watch_transfer_counts.sql` applied, worker
redeployed). First real check: two students hosting the same route within 30 min should both get a merge alert.

2026-12-10, later: no-ticket time rule, `trip_riders`, `hide_profile` and autos are built and tested locally (migration
`20261210000002_app_support.sql`; 151 passed, 1 skipped) and **live on prod** (migration applied, worker redeployed,
`/health/deep` OK). Five no-ticket riders on prod are still `needs_regroup`, probably from the old time rule; the new rule
doesn't move them back.

**App status:** the Expo app now lives in [frontend/](../frontend/README.md). Google sign-in works
in Expo Go against prod. Every Figma screen is built. Trip Details + Join, Host a trip, My Trips + Review, Alerts
and Settle Up were tested with two users in a browser on the local stack, not yet on real phones or prod. The worker sends no CORS headers, so a web build of
the app would need them added for its origin.

## Acceptance checks still open

- [ ] **Push on a real phone** (milestone 3). Needs the app to call `register_push_token(p_token)` with the device's Expo
      push token. Then `/demo/inject-delay` + `/demo/tick-now` on a trip that user is on should buzz the phone.
      Prod has 0 push tokens today. Expo receipts and dead-token cleanup have only run against the mock.
- [ ] **`/parse-trip` on prod with a signed-in user.** Gemini works locally with the same key and the prod worker runs
      with `llm="gemini"`; the first call from the app confirms it end to end.
- [ ] **First live RailRadar call.** The key is set, but every train on prod belongs to a demo trip (demo rows skip the
      real API). The first real trip with a train number is the test; check `api_usage` and `status_events` after it.

## Keys and accounts (each feature has a working fallback today)

- [x] **TomTom on prod** (`TOMTOM_API_KEY` + `ROUTES_PROVIDER=tomtom` on Railway, 2026-12-09). Worker logs
      `routes="tomtom"`; the first fare estimate from the app is the end-to-end check.
- [x] **Aviationstack on prod** (`AVIATIONSTACK_KEY` on Railway, 2026-12-09). Free plan is 100 calls/month
      (3/day budget) and non-commercial; move to the paid plan before a real launch.
- [ ] **AeroAPI** (FlightAware, `AEROAPI_KEY`), optional fallback for flights. The key in `backend/.env` (2026-12-09)
      was rejected by FlightAware ("Invalid API key") and by API.market; check where it came from.
- [ ] **Expo access token** (`EXPO_ACCESS_TOKEN`): only if Expo "enhanced push security" is turned on.

## Before real students use it

- [x] **Retire the exposed `service_role` key** (it was printed in a local terminal session on 2026-12-10): done
      2026-12-11. The legacy API keys are disabled and the old HS256 signing key is revoked.
- [ ] **Remove the demo data on prod** after judging: 40 fake users, 30 fake trips, 60 fake fares and 25 demo travel rows
      (which override real train status). SQL in [operations.md](operations.md#removing-the-demo-data-before-real-use).
      Don't run `/demo/reset` on prod afterwards.
- [ ] **Google sign-in audience**: if the OAuth consent screen is "External / Testing", only listed test users can sign
      in. Publish it, or use "Internal" if the VIT Google Workspace allows it.
- [ ] **Redirect URLs for production builds**: Supabase allows `rideshare-vit://**`, `exp://**` and, for Expo's tunnel,
      `exps://*.on.expo.app` and `exps://*.on.expo.app/**`. Remove the `exps://` entries before launch, and add the
      production build's scheme if it differs.
- [ ] **Decide on `LLM_REWRITE`** (AI-reworded alerts): off now; on adds ~4 s per alert and uses free Gemini quota.
- [x] **Members with no train or flight** no longer go to `needs_regroup` on approval: their window is when the cab
      leaves, not an arrive-by time (2026-12-10).
- [x] **Auto fare** on VIT ↔ Katpadi uses the state rate, and other vehicles use operators' published rates (2026-12-11).
- [ ] **Recheck published rates** every few months (`tariffs.source_note`). SUV and Innova to Katpadi are estimates: no
      operator publishes a local rate. Bengaluru tolls are ₹135–380 because toll sites disagree.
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
- [ ] Merge suggestions are only looked for when a trip is created, and at most one per new trip. A trip that becomes
      under-filled later (someone leaves) isn't re-checked.
- [ ] `trip_day_counts` per-route numbers use the exact `route_key`; `/search` also matches origins within 2 km, so the
      two can differ slightly.
- [ ] Past-date route watches are kept (they never match). Delete them in a cleanup job if the table grows.
- [ ] `/parse-trip` could also suggest the time window (it fills everything else).
- [ ] Throughput (~1 job/s): fewer round trips per agent run (e.g. batch the per-step checkpoint and event writes).
- [ ] Move rate limits, the route cache and provider cooldowns to Postgres if the worker ever runs more than one copy.

## Gaps against the app's screen list (v2, 2026-12-09)

The app team's screen list asks for things the backend doesn't support yet. Until they're built, the app should hide
them or work around them as noted.

- [ ] **Delete account** (in Figma, left out of the app on 2026-12-11): there's no RPC or endpoint. It needs a `delete_account` RPC or worker endpoint
      that leaves or cancels the user's trips, removes their push tokens, deletes or anonymises the profile and
      deletes the auth user. Decide first what happens to trips they host and to unpaid settlements.
- [x] **Notification switches** (Settings): live on prod since 2026-12-11 (`profiles.push_trips` and `push_delays`). They
      have no visible effect until the app registers for push.
- [ ] **"searching" and "matched" status chips** (My Trips): these statuses don't exist. Map them in the app (open trip
      → searching, approved member → matched; regrouped = `needs_regroup`, settle up = `awaiting_settlement`) or
      agree on new names.
- [ ] **Route on the Results map**: `/search` returns no route line. `trips.route_polyline` (filled once the agent
      plans the trip) could be added to the results cheaply. Until then, Results shows start and destination pins.
- [ ] **Per-head fare on Trip Detail**: `trips` stores only the total fare range (it depends on route, vehicle and
      time, not headcount). The app divides it by the seats taken, which can round differently from `/search`'s
      `per_head_*`. Expose per-head on the trip (a view or RPC) if the two must match exactly.

## App and demo

- [ ] **The Expo app** ([frontend/](../frontend/README.md)): check the newest screens on both phones (see "App status"). Left out of the
      first version because Figma doesn't have them: `/parse-trip` text entry, day counts, push registration (Expo Go
      on Android can't receive push; alerts arrive through Realtime).
- [ ] **Rehearse the demo** with the app open: [demo.md](demo.md).
