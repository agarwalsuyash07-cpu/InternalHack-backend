# RideShare VIT: Frontend Contract

The app talks to **Supabase** (tables through RLS, state changes through RPCs, Realtime) and a few **worker HTTP endpoints**.
It never holds the service-role key. Types are generated into `types/database.ts`; copy that file into the app.

All timestamps are ISO-8601 UTC (`timestamptz`); convert to Asia/Kolkata for display. Money is integer rupees.

Client config: `SUPABASE_URL=https://reapdbdeyqavdupeqptv.supabase.co`, key = the **publishable** key (Dashboard → Settings → API Keys). Worker base URL: `https://worker-production-c8f11d96.up.railway.app` (send `Authorization: Bearer <session.access_token>`).

---

## 1. Auth

- Google only, VIT accounts only (`@vitstudent.ac.in`).
- Sign in:
  ```ts
  supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: makeRedirectUri(), queryParams: { hd: 'vitstudent.ac.in', prompt: 'select_account' } },
  })
  ```
  `hd` is only a hint. The server rejects other domains with the message **`Only VIT student accounts can sign in.`**,
  which comes back in the redirect as `error_description`. Show it as is.
- On first sign-in, a `profiles` row is created automatically with `full_name`, `email` and `avatar_url` from Google.
  Ask the user to fill in `gender`, `phone`, `upi_id` and `gender_pref` (direct update on `profiles`, see below).
- After sign-in, call `register_push_token(<ExpoPushToken[...]>)`. Before signing out, call
  `unregister_push_token(<same token>)`, or the device keeps receiving that account's pushes.

---

## 2. Tables the app may read (RLS-filtered)

| Table / view | What you get |
|---|---|
| `profiles` | **Your own row only.** You may update `full_name, avatar_url, gender, phone, upi_id, gender_pref, hide_profile, push_trips, push_delays`. `push_delays` = pushes about delays, changed times and money; `push_trips` = all other pushes. Switching one off only stops the push: the alert row is still written. |
| `public_profiles` (view) | `id, full_name, gender, avatar_url` for any user (names and avatars on trip cards). With `hide_profile` on, strangers get `"VIT student"` and no avatar; people on the same trip, or with a request between them and the host, still see the real ones. `/search` hosts and `trip_riders` follow the same rule. |
| `places` | All known places: `id, label, kind, lat, lng, cluster_key, radius_m`. |
| `trips` | Trips with status `open/full/confirmed`, plus every trip you belong to. The host may update `pickup_point, auto_approve`. |
| `trip_members` | Your own rows. The host sees all rows of their trip, pending requests included. Approved members see non-pending rows of their trips. |
| `alerts` | Your own alerts. You may update `read`. |
| `agent_events` | The trip timeline (`step, summary, created_at`), visible only to approved members of that trip. |
| `settlements` | Settlements of trips where you are an approved member. |
| `fare_reports`, `tariffs`, `app_config` | Read-only reference data. |
| `merge_proposals` | Merge suggestions for trips you host: `id, keep_trip_id, drop_trip_id, keep_ok, drop_ok, status (pending/merged/declined/invalid)`. Answer with `respond_merge`. |
| `route_watches` | Your own saved searches (`date, time, dest_cluster, ...`). Create with `POST /watches`; stop one with a plain `delete`. List only `date >= today`: past ones stay but never match. |

Everything else (jobs, push_tokens, status_events, ...) is invisible to the app.

Phone and UPI ID of co-members: **`get_member_contacts(p_trip_id uuid)`**, which returns
`{user_id, full_name, phone, upi_id}[]` only when you and they are both approved members of that trip. Otherwise it returns an empty list.

### Trip status flow
`open ↔ full → (confirmed) → awaiting_settlement → settled`, or `cancelled` at any point before settlement. A trip whose
host rode alone goes to `completed` instead of `awaiting_settlement` (no settle-up). An open trip can also end as
`merged`: its riders moved to the trip in `trips.merged_into`, so open that one instead.
`awaiting_settlement` is set automatically about 60 min after the expected arrival.

### Member status
`pending | approved | declined | left | removed | needs_regroup`. `needs_regroup` means a delay broke your schedule and
the app should show the regroup alert. A pending request may already exist on another trip.

---

## 3. RPCs (`supabase.rpc(name, params)`)

Errors come back as `error.message = "CODE: human message"` and `error.hint = "CODE"`. Switch on `hint`.

| RPC | Params | Returns | Error codes |
|---|---|---|---|
| `create_trip` | `payload` jsonb (below) | trip `uuid` | `BAD_DIRECTION, BAD_WINDOW, WINDOW_PAST, BAD_VEHICLE, OVER_CAPACITY, BAD_GENDER_PREF, GENDER_REQUIRED, TRAVEL_DETAILS_REQUIRED, BAD_TRAVEL_TYPE, BAD_PLACE, BAD_LOCATION, UNKNOWN_AREA, SAME_AREA, AUTO_ROUTE` (autos: VIT ↔ Katpadi only) |
| `request_join` | `p_trip_id, p_seats=1, p_bags=0, p_travel_type='none', p_travel_no, p_travel_date, p_scheduled_time, p_window_start, p_window_end` | member `uuid` | `TRIP_NOT_FOUND, TRIP_NOT_OPEN, ALREADY_MEMBER, BAD_REQUEST, TRIP_FULL, NO_LUGGAGE_SPACE, GENDER_MISMATCH, WINDOW_MISMATCH, TRAVEL_DETAILS_REQUIRED` |
| `respond_join` | `p_member_id, p_approve bool` | void | `MEMBER_NOT_FOUND, NOT_HOST, NOT_PENDING, TRIP_NOT_OPEN, TRIP_FULL, NO_LUGGAGE_SPACE, GENDER_MISMATCH` |
| `leave_trip` | `p_trip_id, p_new_host_id=null` (host only: the rider who takes over; default is the earliest-joined rider) | void | `TRIP_NOT_FOUND, NOT_MEMBER, NOT_HOST, BAD_NEW_HOST, TRIP_LOCKED` |
| `cancel_trip` | `p_trip_id` | void | `TRIP_NOT_FOUND, NOT_HOST, TRIP_LOCKED` |
| `remove_member` | `p_member_id` (host only; approved or `needs_regroup` riders) | void | `MEMBER_NOT_FOUND, NOT_HOST, CANNOT_REMOVE_HOST, NOT_REMOVABLE, TRIP_LOCKED` |
| `submit_settlement` | `p_trip_id, p_total int, p_provider ('uber','ola','rapido','maya','red_taxi','other'), p_vehicle=null, p_split=null` | void | `NOT_HOST, NOT_AWAITING_SETTLEMENT, ALREADY_SUBMITTED, BAD_TOTAL, BAD_PROVIDER, BAD_VEHICLE, SPLIT_MISMATCH` |
| `mark_paid` | `p_settlement_id` | void | `SETTLEMENT_NOT_FOUND, NOT_YOUR_SETTLEMENT` |
| `confirm_paid` | `p_settlement_id` | void | `SETTLEMENT_NOT_FOUND, NOT_HOST` |
| `register_push_token` | `p_token` (`ExponentPushToken[...]`) | void | `BAD_TOKEN` |
| `unregister_push_token` | `p_token` | void | (none; only removes your own token) |
| `get_member_contacts` | `p_trip_id` | rows | (none; empty if not allowed) |
| `trip_riders` | `p_trip_ids uuid[]` | rows `{trip_id, first_name, gender, role, seats}` of approved riders, host first. Works before joining, for trips you can see | (none) |
| `respond_merge` | `p_proposal_id, p_accept bool` (either host) | `pending` (waiting for the other host), `merged`, `declined` or `invalid` (the trips changed and no longer fit) | `PROPOSAL_NOT_FOUND, NOT_HOST, PROPOSAL_CLOSED` |
| `trip_day_counts` | `p_route_key=null` (e.g. `'VIT->MAA'`), `p_days=14` (1–31) | rows `{day, trips, riders, route_trips, route_riders, is_peak}` from today (IST) | (none) |

Any RPC can also return `UNAUTHENTICATED`.

**`create_trip` payload**
```jsonc
{
  "origin_place_id": "uuid",            // or origin_lat + origin_lng (must be near a known place)
  "dest_place_id": "uuid",              // or dest_lat + dest_lng
  "direction": "to_hub" | "from_hub",   // to_hub = going to catch a train/flight
  "window_start": "2026-12-10T03:00:00Z",
  "window_end":   "2026-12-10T05:00:00Z",
  "vehicle": "auto" | "hatchback" | "sedan" | "suv" | "innova",
  "seats_total": 4, "bags_total": 3,    // optional; default = vehicle capacity
  "seats": 1, "bags": 1,                // the host's own load
  "gender_pref": "any" | "same",
  "auto_approve": false,
  "pickup_point": "Main gate",
  "travel_type": "train" | "flight" | "none",
  "travel_no": "12608", "travel_date": "2026-12-10", "scheduled_time": "2026-12-10T08:10:00Z"
}
```
`scheduled_time` is the departure for `to_hub` and the arrival for `from_hub`. For trains, `travel_date` is the date the
train starts from its source station.

**No ticket** (`travel_type: "none"`): that rider has no arrival deadline, only their window. If nobody on the trip has a
ticket, `leave_at` is the middle of the host's window. Otherwise the tickets decide, and the cab never leaves after the
end of a no-ticket rider's window. `/estimate` always reads `time` as the
train/flight time, so ignore its `leave_at` for a rider without a ticket.

**Merging trips.** When a new trip is hosted, the backend looks for one open trip on the same route and direction whose
time is within `app_config.merge_buffer_min` (30 min) and whose riders fit in one cab. Both hosts get a `merge_suggested`
alert; fetch the proposal from `merge_proposals` by trip id. When both accept, the smaller trip's riders join the bigger
one, the smaller trip becomes `merged`, pending requests on it are declined, and everyone gets a `merged` alert. The
agent then re-plans the pickup time.

**Live day counts.** `trips` = trips hosted that day (open, full or confirmed), `riders` = seats booked on them, the
`route_*` columns are the same for `p_route_key` only, and `is_peak` marks the holiday dates in
`app_config.vacation_peak_dates`. Re-fetch when the search screen opens.

**`p_split`** (optional custom split): `{ "<member_id>": amount, ... }`. It must list every approved member (host included)
exactly once, use whole rupees, and add up to `p_total`. By default the total is split equally, rounded to ₹1, with the
remainder going to the host. The host's own share is marked `confirmed` automatically. Members pay by UPI (deep link
`upi://pay?pa=<host upi_id>&am=<amount>&cu=INR`), then call `mark_paid`. The host calls `confirm_paid`.

---

## 4. Realtime subscriptions

Use `postgres_changes` (RLS applies, so you only get rows you can read):

| Channel | Table | Filter | Use |
|---|---|---|---|
| `alerts:<uid>` | `alerts` | `user_id=eq.<uid>` | Notification inbox, badge |
| `trip:<id>` | `trips` | `id=eq.<id>` | leave_at, pickup_point, fare range, status |
| `trip-members:<id>` | `trip_members` | `trip_id=eq.<id>` | Joins, leaves, delays (`latest_delay_min`, `travel_status`) |
| `trip-timeline:<id>` | `agent_events` | `trip_id=eq.<id>` | Agent timeline ("Train 12608 delayed 35 min → pickup moved …") |
| `trip-settle:<id>` | `settlements` | `trip_id=eq.<id>` | Settle-up progress |

---

## 5. Worker HTTP endpoints

Base URL: `EXPO_PUBLIC_WORKER_URL`. Send `Authorization: Bearer <supabase access_token>` (from `supabase.auth.getSession()`).
The full schema is the worker's OpenAPI at `GET /openapi.json` (Swagger UI at `/docs`).

### `POST /search` (rate limit 60/min per user)
```jsonc
// request
{ "origin": {"place_id": "uuid"} | {"lat": 12.97, "lng": 79.15},
  "destination": {"place_id": "uuid"} | {"lat": .., "lng": ..},
  "date": "2026-12-10", "time": "2026-12-10T04:30:00Z", "flex_minutes": 60, "seats": 1, "bags": 1 }
// response: up to 20 trips, best first
{ "results": [ { "trip_id": "uuid", "route_key": "VIT->MAA", "leave_at": "...", "window_start": "...", "window_end": "...",
    "vehicle": "sedan", "seats_left": 2, "bags_left": 1, "gender_pref": "any", "member_genders": ["male","female"],
    "host": {"id": "uuid", "full_name": "...", "avatar_url": null},
    "fare_low": 2800, "fare_high": 3300, "per_head_low": 700, "per_head_high": 830, "fare_basis": "paid_fares", "fare_n": 14,
    "score": 12.5, "origin_distance_m": 350 } ] }
```

### `POST /estimate` (rate limit 60/min per user)
```jsonc
// request
{ "origin": {...}, "destination": {...}, "date": "2026-12-10", "time": "2026-12-10T08:10:00Z",
  "vehicle": "sedan", "people": 3, "direction": "to_hub" }
// response
{ "distance_m": 135000, "duration_s": 9900, "approximate": false, "leave_at": "...",
  "polyline": "_p~iF~ps|U..." | null,   // the road, Google encoded (precision 5); null when approximate
  "fare_low": 2800, "fare_high": 3300, "per_head_low": 940, "per_head_high": 1100,
  "fare_basis": "paid_fares" | "tariff" | "distance", "fare_n": 14 }
```
For `to_hub`, `time` is the train/flight departure and `leave_at` is the suggested time to leave. For `from_hub`, `time` is
the arrival and `leave_at` is the pickup time.

### `POST /parse-trip` (rate limit 10/min per user)
```jsonc
// request
{ "text": "Need a cab from VIT to Chennai airport on 12 Dec, flight 6E 2341 at 9:30am, 2 bags" }
// 200: a complete draft to prefill the create-trip form (keys match create_trip's payload)
{ "draft": { "direction": "to_hub", "origin_place_id": "...", "origin_label": "VIT Vellore (Main Gate)",
             "dest_place_id": "...", "dest_label": "Chennai Airport", "travel_date": "2026-12-12", "time": "09:30",
             "travel_type": "flight", "travel_no": "6E 2341", "scheduled_time": "2026-12-12T09:30:00+05:30",
             "seats": null, "bags": 2, "vehicle": null, "gender_pref": null },
  "missing": [] }
// 422 (couldn't read everything): same draft shape with nulls for what wasn't understood → prefill and show the form
{ "detail": "Some details are missing.", "draft": { ... }, "missing": ["travel_date", "time"] }
// If the LLM call itself failed, detail is "Couldn't read that; please check the form." and draft comes from the
// built-in rule-based parser. Handle both the same way.
// `time` is the train/flight time when one is given, otherwise when they want to leave (IST). You still pick the
// window (window_start/window_end) in the form. null seats/bags/vehicle/gender_pref = use the form defaults.
// 429: rate limited
```

### `POST /watches` (rate limit 20/min per user)
Same request body as `/search`. Saves it as a route watch: the user gets a `route_match` alert for each new trip that
`/search` would show them, until the date passes, they delete the watch, or they hold a seat or request on a trip to
that destination that day. Returns `{ "watch_id": "uuid" }`. `422` past date or unknown destination, `409` already 10
active watches.

### Health
`GET /health` (no auth) and `GET /health/deep` (no auth): DB, queue depth, last monitor run, API usage.

### Errors
`401` invalid or missing token. `422` validation error (FastAPI format, `detail[]`), except `/parse-trip`, whose 422
carries a partial `draft` (see above). `429` rate limited: wait for the `Retry-After` seconds (60).

---

## 6. Alert types (`alerts.type`)
`delay, regroup, schedule_change, join_request, approved, declined, settle_up, payment, cancelled, member_left,
merge_suggested, merged, route_match`.
A rider removed by the host gets a `declined` alert titled "Removed from trip"; a pending request on a trip that merged
away gets one titled "Trip merged". When the host leaves, `member_left` names the new host. `merge_suggested` also comes
with variants "Merge declined" (the other host said no) and "Merge cancelled" (the trips no longer fit).
Each alert also arrives as an Expo push with `data = { type, trip_id, alert_id }`. Use `trip_id` to deep-link.
