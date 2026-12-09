-- RideShare VIT core schema. All times timestamptz (UTC); money in integer rupees.

create schema if not exists private;

create or replace function private.set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- profiles
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null default '',
  email text not null,
  avatar_url text,
  gender text not null default 'undisclosed' check (gender in ('male', 'female', 'other', 'undisclosed')),
  phone text,
  upi_id text,
  gender_pref text not null default 'any' check (gender_pref in ('any', 'same')),
  created_at timestamptz not null default now()
);

create table public.push_tokens (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  expo_token text not null unique,
  created_at timestamptz not null default now()
);
create index push_tokens_user_id_idx on public.push_tokens (user_id);

create table public.places (
  id uuid primary key default gen_random_uuid(),
  label text not null,
  kind text not null check (kind in ('campus', 'airport', 'station', 'city', 'custom')),
  lat double precision not null,
  lng double precision not null,
  cluster_key text not null,
  radius_m integer not null default 2000 check (radius_m > 0)
);
create index places_cluster_key_idx on public.places (cluster_key);

create table public.trips (
  id uuid primary key default gen_random_uuid(),
  host_id uuid not null references public.profiles (id),
  origin_place_id uuid references public.places (id),
  dest_place_id uuid references public.places (id),
  origin_lat double precision not null,
  origin_lng double precision not null,
  dest_lat double precision not null,
  dest_lng double precision not null,
  route_key text not null,
  direction text not null check (direction in ('to_hub', 'from_hub')),
  date date not null,
  window_start timestamptz not null,
  window_end timestamptz not null,
  vehicle text not null check (vehicle in ('hatchback', 'sedan', 'suv', 'innova')),
  seats_total integer not null check (seats_total between 1 and 7),
  bags_total integer not null check (bags_total between 0 and 10),
  gender_pref text not null default 'any' check (gender_pref in ('any', 'same')),
  auto_approve boolean not null default false,
  status text not null default 'open'
    check (status in ('open', 'full', 'confirmed', 'completed', 'awaiting_settlement', 'settled', 'cancelled')),
  est_distance_m integer,
  est_duration_s integer,
  route_polyline text,
  leave_at timestamptz,
  pickup_point text,
  fare_low integer,
  fare_high integer,
  fare_basis text check (fare_basis in ('paid_fares', 'tariff', 'distance')),
  fare_n integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (window_end > window_start)
);
create index trips_host_id_idx on public.trips (host_id);
create index trips_origin_place_id_idx on public.trips (origin_place_id);
create index trips_dest_place_id_idx on public.trips (dest_place_id);
create index trips_date_status_idx on public.trips (date, status);
create index trips_status_idx on public.trips (status);
create index trips_route_key_idx on public.trips (route_key);
create index trips_leave_at_idx on public.trips (leave_at);
create trigger trips_updated_at before update on public.trips
  for each row execute function private.set_updated_at();

create table public.trip_members (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete cascade,
  user_id uuid not null references public.profiles (id),
  role text not null default 'member' check (role in ('host', 'member')),
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'declined', 'left', 'removed', 'needs_regroup')),
  seats integer not null default 1 check (seats between 1 and 6),
  bags integer not null default 0 check (bags between 0 and 6),
  travel_type text not null default 'none' check (travel_type in ('train', 'flight', 'none')),
  travel_no text,
  travel_date date,
  scheduled_time timestamptz,
  latest_delay_min integer not null default 0,
  travel_status text not null default 'ok' check (travel_status in ('ok', 'unknown', 'departed', 'arrived', 'cancelled')),
  window_start timestamptz not null,
  window_end timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (trip_id, user_id),
  check (window_end > window_start),
  check (travel_type = 'none' or (travel_no is not null and travel_date is not null and scheduled_time is not null))
);
create index trip_members_user_id_idx on public.trip_members (user_id);
create index trip_members_trip_status_idx on public.trip_members (trip_id, status);
create index trip_members_travel_idx on public.trip_members (travel_type, travel_no, travel_date) where travel_type <> 'none';
create index trip_members_scheduled_time_idx on public.trip_members (scheduled_time);
create trigger trip_members_updated_at before update on public.trip_members
  for each row execute function private.set_updated_at();

create table public.status_events (
  id bigint generated always as identity primary key,
  provider text not null,
  travel_type text not null check (travel_type in ('train', 'flight')),
  travel_no text not null,
  travel_date date not null,
  delay_min integer,
  status_text text,
  raw jsonb,
  fetched_at timestamptz not null default now()
);
create index status_events_item_idx on public.status_events (travel_type, travel_no, travel_date, fetched_at desc);

create table public.api_usage (
  provider text not null,
  day date not null,
  calls integer not null default 0,
  primary key (provider, day)
);

create table public.tariffs (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('maya', 'red_taxi', 'makemytrip', 'other')),
  vehicle text not null check (vehicle in ('hatchback', 'sedan', 'suv', 'innova')),
  route_key text not null,
  base_fare integer,
  per_km integer,
  package_price integer,
  included_km integer,
  updated_at timestamptz not null default now(),
  source_note text
);
create index tariffs_route_vehicle_idx on public.tariffs (route_key, vehicle);

create table public.fare_reports (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid references public.trips (id) on delete set null,
  route_key text not null,
  provider text not null check (provider in ('uber', 'ola', 'rapido', 'maya', 'red_taxi', 'other')),
  vehicle text not null check (vehicle in ('hatchback', 'sedan', 'suv', 'innova')),
  amount integer not null check (amount > 0),
  travelled_at timestamptz not null,
  daypart text not null check (daypart in ('morning', 'afternoon', 'evening', 'night')),
  daytype text not null check (daytype in ('weekday', 'weekend', 'vacation_peak')),
  source text not null check (source in ('settle_up', 'seed')),
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);
create index fare_reports_bucket_idx on public.fare_reports (route_key, vehicle, daypart, daytype);
create index fare_reports_trip_id_idx on public.fare_reports (trip_id);
create index fare_reports_created_by_idx on public.fare_reports (created_by);

create table public.settlements (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete cascade,
  member_id uuid not null references public.trip_members (id) on delete cascade,
  amount integer not null check (amount >= 0),
  status text not null default 'pending' check (status in ('pending', 'marked_paid', 'confirmed')),
  updated_at timestamptz not null default now(),
  unique (trip_id, member_id)
);
create index settlements_member_id_idx on public.settlements (member_id);
create index settlements_trip_status_idx on public.settlements (trip_id, status);
create trigger settlements_updated_at before update on public.settlements
  for each row execute function private.set_updated_at();

create table public.alerts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  trip_id uuid references public.trips (id) on delete cascade,
  type text not null check (type in ('delay', 'regroup', 'schedule_change', 'join_request', 'approved',
                                     'declined', 'settle_up', 'payment', 'cancelled', 'member_left')),
  title text not null,
  body text not null,
  read boolean not null default false,
  dedupe_key text not null unique,
  created_at timestamptz not null default now()
);
create index alerts_user_created_idx on public.alerts (user_id, created_at desc);
create index alerts_trip_id_idx on public.alerts (trip_id);

create table public.agent_events (
  id bigint generated always as identity primary key,
  trip_id uuid not null references public.trips (id) on delete cascade,
  run_id uuid not null,
  step text not null,
  summary text not null,
  input jsonb,
  output jsonb,
  created_at timestamptz not null default now()
);
create index agent_events_trip_created_idx on public.agent_events (trip_id, created_at);

create table public.trip_state (
  trip_id uuid primary key references public.trips (id) on delete cascade,
  state jsonb not null,
  version integer not null default 0,
  updated_at timestamptz not null default now()
);

create table public.jobs (
  id bigint generated always as identity primary key,
  type text not null check (type in ('trip_created', 'join_requested', 'member_changed', 'travel_status_changed',
                                     'trip_tick', 'fare_reported', 'notify', 'push_receipts')),
  payload jsonb not null default '{}',
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed', 'dead')),
  attempts integer not null default 0,
  max_attempts integer not null default 5,
  run_after timestamptz not null default now(),
  idempotency_key text not null unique,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index jobs_queued_idx on public.jobs (run_after, created_at) where status = 'queued';
create index jobs_status_idx on public.jobs (status);
create trigger jobs_updated_at before update on public.jobs
  for each row execute function private.set_updated_at();

create table public.app_config (
  key text primary key,
  value jsonb not null
);

create table public.mock_travel_status (
  travel_type text not null check (travel_type in ('train', 'flight')),
  travel_no text not null,
  travel_date date not null,
  delay_min integer,
  status_text text not null default 'running',
  updated_at timestamptz not null default now(),
  primary key (travel_type, travel_no, travel_date)
);
