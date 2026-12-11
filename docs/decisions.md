# Decisions and known limits

## Decisions

| Decision | Why |
|---|---|
| The app talks to Supabase directly; state changes only through RPCs | RLS gives per-row security without a custom API for every screen; RPCs keep multi-row changes (join, leave, settle-up) atomic with clear error codes. Realtime comes for free. |
| One worker container (API + job runner + monitor) | Smallest thing that works for a hackathon; nothing to coordinate. In-memory caches and limits rely on it (see limits). |
| Job queue in Postgres (`SKIP LOCKED`), not a broker | Jobs are enqueued by triggers in the same transaction as the change, so nothing is lost and nothing runs for a rolled-back change. One less service. |
| Session pooler (`:5432`), not the transaction pooler | Advisory locks and prepared statements need a session. The direct host is IPv6-only and Railway's IPv6 egress isn't documented. |
| Worker in Singapore, database in Mumbai | Railway has no Indian region; Singapore is closest. Cost: about one job per second. |
| Every external API has a Real and a Mock client, picked by env | Tests and demos run without keys or quota; prod switches per provider. |
| Aviationstack for flights, not AeroDataBox | AeroDataBox needs paid credits. Aviationstack's free plan (100 calls/month, HTTPS) covers a demo and light use; a real launch needs its paid plan (non-commercial terms on free). |
| TomTom for routes, not Google | Google Routes needs a verified billing account, which we couldn't get. TomTom's free tier (2,500 calls/day, no card) is traffic-aware like Google's; OpenRouteService is free too but has no traffic, so drive times would be worse. The route cache (24 h) keeps us far below the limit. |
| Demo rows win over real providers | A live demo can't depend on a real train being late, and must not burn the tiny RailRadar quota. |
| Adaptive polling + daily budget + one fetch per train per cycle | RailRadar's free tier is 100 calls/month. Polling only near departure/arrival, and soonest trains first, spends it where it matters. |
| Missing or failed travel data never reschedules | A wrong reschedule is worse than none; members show `unknown` instead. |
| The agent is deterministic code; the LLM never decides | Decisions about people's rides must be explainable and testable. The LLM only fills a form and, optionally, rewords alerts. |
| Agent = plain state machine with all branching in `router.py` | Easy to read and test; each step's summary goes to `agent_events` so the app can show why something changed. Structured so LangGraph could replace the loop later. |
| One agent run per trip, in one transaction, idempotent per job | Concurrent triggers on the same trip can't interleave; a replayed job sends nothing twice. |
| The trip follows its host | The host owns the booking. If the host is late, the others are regrouped rather than the trip disowning its host. |
| A regrouped member gets a request on another trip, not a seat | The other host keeps control unless they chose auto-approve. Nobody is removed silently; host and member are always told. |
| Home map is `react-native-maps`: Apple Maps on iPhone, Google Maps on Android; the road comes from our worker (TomTom) | It's the map library Expo Go includes, so no API key is needed for the demo. Google Directions needs a billing account; `/estimate` already fetches the road and caches it. |
| No ticket means "the time the cab leaves", not "arrive by" | That's what students mean when they pick a time without a train or flight. The old arrive-by reading put `leave_at` outside the rider's own window, so they were dropped on approval. With no tickets at all the host's chosen time (middle of their window) wins. |
| `hide_profile` masks the name and the photo, and only from strangers | A photo identifies someone as well as a name does. Co-riders, and a host and their requesters, need to know who they're dealing with. |
| `trip_riders` returns first name, gender, role and seats, nothing else | Enough to decide whether to join; user ids, trains, phones and UPI ids stay behind approval. |
| Autos only on VIT ↔ Katpadi | No auto goes to Chennai or Bengaluru; `create_trip` refuses with `AUTO_ROUTE`. |
| Fares from paid fares first, then tariffs, then distance | Real fares students paid are the best signal; every settle-up adds one. p25–p75 shows a range, not false precision. Tariffs are operators' published rates, so there are no made-up paid fares to outrank them. |
| Settle-up remainder goes to the host | Splits stay whole rupees and members never pay more than an equal share. |
| Times stored in UTC, shown in IST; money in whole rupees | One convention everywhere; no float money. |
| Gemini free tier as the default LLM, Claude optional | Claude's API is paid. Gemini's free tier covers this load and supports JSON-schema output. Trade-off: on the free tier Google may use prompts to improve its products, so only trip-request and alert text are sent. |
| Plain HTTP for Gemini, official SDK for Claude | No new dependency for one call. Gemini's reply shape was checked live (2026-12-09). |
| Logs are JSON with a scrubber | The spec forbids logging tokens, phones or UPI ids; the scrubber is the safety net behind careful log calls. |

## Known limits

- **Single container**: rate limits, the route-estimate cache (24 h) and provider cooldowns are in memory. Scaling out
  needs them in Postgres/Redis first.
- **Throughput**: about one job per second on prod. A demo reset takes ~2 minutes to settle.
- **Deploys**: jobs cut off mid-batch by a deploy wait up to 5 minutes before they're retried.
- **RailRadar free quota**: ~3 calls a day. Only cancellation is mapped from its status text (the full list isn't
  published); departure/arrival at *our* station is inferred from time, because members don't store a station code.
- **Flights**: live data comes from Aviationstack (`AVIATIONSTACK_KEY`, verified live 2026-12-09). The free plan is 100
  calls/month (3/day budget), non-commercial only, and can't filter by date, so the client picks `flight_date` from the
  reply. Its times are local but labelled `+00:00`; only `delay` and scheduled-vs-estimated differences are used.
  AeroDataBox (needs paid credits) and AeroAPI stay as optional fallbacks; AeroAPI's fields are unverified.
- **Routes**: without a TomTom key, distance and drive time are approximations (straight line × 1.3, 45 km/h).
- **Gemini free tier**: its request limits for this model weren't published where we looked; when exhausted,
  `/parse-trip` falls back to the rule-based parser and rewording to the template.
- **`/parse-trip`** fills places, date, time, travel, seats, bags, vehicle and gender preference, not the time window.
- **Alerts**: if the host leaves and a new host takes over, the other members get two "left" alerts.
- **Regroup**: if the other host declines the regrouped member, nothing further happens automatically (they were told).
- **Solo trips** go to `completed` at the end, with no settle-up.
- **No paging**: nothing alerts anyone when the worker is down; `/health/deep` shows it.
- **Supabase free plan**: the project pauses after a week of inactivity; no point-in-time backups.
