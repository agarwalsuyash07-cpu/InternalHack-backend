-- Helpers (private) and client-facing RPCs (public, security definer). Errors are "CODE: message".

create or replace function private.fail(p_code text, p_msg text) returns void
language plpgsql set search_path = '' as $$
begin
  raise exception '%: %', p_code, p_msg using errcode = 'P0001', hint = p_code;
end $$;

create or replace function private.cfg(p_key text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select value from public.app_config where key = p_key;
$$;

create or replace function private.haversine_m(lat1 float8, lng1 float8, lat2 float8, lng2 float8) returns float8
language sql immutable set search_path = '' as $$
  select 2 * 6371000 * asin(sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2)
    + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)));
$$;

-- Nearest known place whose radius covers the point.
create or replace function private.cluster_for(p_lat float8, p_lng float8) returns text
language sql stable security definer set search_path = '' as $$
  select p.cluster_key from public.places p
  where private.haversine_m(p_lat, p_lng, p.lat, p.lng) <= p.radius_m
  order by private.haversine_m(p_lat, p_lng, p.lat, p.lng)
  limit 1;
$$;

-- Mirrors app/services/fares.py daypart(): IST hour buckets.
create or replace function private.daypart(p_ts timestamptz) returns text
language sql immutable set search_path = '' as $$
  select case
    when h >= 5 and h < 12 then 'morning'
    when h >= 12 and h < 17 then 'afternoon'
    when h >= 17 and h < 21 then 'evening'
    else 'night' end
  from (select extract(hour from p_ts at time zone 'Asia/Kolkata')::int as h) x;
$$;

-- Mirrors app/services/fares.py daytype().
create or replace function private.daytype(p_ts timestamptz) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when coalesce(private.cfg('vacation_peak_dates'), '[]'::jsonb) ? d::text then 'vacation_peak'
    when extract(isodow from d) in (6, 7) then 'weekend'
    else 'weekday' end
  from (select (p_ts at time zone 'Asia/Kolkata')::date as d) x;
$$;

create or replace function private.enqueue_job(p_type text, p_payload jsonb, p_key text,
                                                p_run_after timestamptz default now()) returns void
language sql security definer set search_path = '' as $$
  insert into public.jobs (type, payload, idempotency_key, run_after)
  values (p_type, p_payload, p_key, p_run_after)
  on conflict (idempotency_key) do nothing;
$$;

-- User-facing alert + push, rendered by the worker from app/templates/messages.py.
create or replace function private.notify(p_user_ids uuid[], p_trip_id uuid, p_type text, p_params jsonb, p_key text)
returns void language sql security definer set search_path = '' as $$
  select private.enqueue_job('notify',
    jsonb_build_object('user_ids', to_jsonb(p_user_ids), 'trip_id', p_trip_id, 'type', p_type,
                       'params', coalesce(p_params, '{}'::jsonb), 'event_key', p_key),
    'notify:' || p_type || ':' || p_key)
  where cardinality(p_user_ids) > 0;
$$;

create or replace function private.now_key() returns text
language sql volatile set search_path = '' as $$
  select (floor(extract(epoch from clock_timestamp()) * 1000))::bigint::text;
$$;

create or replace function private.require_uid() returns uuid
language plpgsql stable set search_path = '' as $$
declare v uuid := auth.uid();
begin
  if v is null then perform private.fail('UNAUTHENTICATED', 'Sign in first.'); end if;
  return v;
end $$;

-- Seats/bags taken by approved members.
create or replace function private.capacity_used(p_trip_id uuid, out seats int, out bags int)
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(m.seats), 0)::int, coalesce(sum(m.bags), 0)::int
  from public.trip_members m where m.trip_id = p_trip_id and m.status = 'approved';
$$;

-- Flip open <-> full from current approved load.
create or replace function private.refresh_fill(p_trip_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_used int; v_total int;
begin
  select (private.capacity_used(p_trip_id)).seats, t.seats_total into v_used, v_total
  from public.trips t where t.id = p_trip_id;
  update public.trips set status = case when v_used >= v_total then 'full' else 'open' end
  where id = p_trip_id and status in ('open', 'full')
    and status <> case when v_used >= v_total then 'full' else 'open' end;
end $$;

-- Mirrors app/services/matcher.py gender_compatible(): checked both ways against host and approved members.
create or replace function private.gender_compatible(p_trip_id uuid, p_user_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  with u as (select gender, gender_pref from public.profiles where id = p_user_id),
       t as (select t.gender_pref, h.gender as host_gender
             from public.trips t join public.profiles h on h.id = t.host_id where t.id = p_trip_id),
       mem as (select p.gender, p.gender_pref from public.trip_members m
               join public.profiles p on p.id = m.user_id
               where m.trip_id = p_trip_id and m.status = 'approved' and m.user_id <> p_user_id)
  select
    (t.gender_pref = 'any' or (u.gender <> 'undisclosed' and u.gender = t.host_gender))
    and (u.gender_pref = 'any' or (u.gender <> 'undisclosed' and not exists (select 1 from mem where mem.gender <> u.gender)))
    and not exists (select 1 from mem where mem.gender_pref = 'same' and mem.gender <> u.gender)
  from u, t;
$$;

create or replace function private.check_travel(p_type text, p_no text, p_sched timestamptz) returns void
language plpgsql set search_path = '' as $$
begin
  if p_type not in ('train', 'flight', 'none') then
    perform private.fail('BAD_TRAVEL_TYPE', 'travel_type must be train, flight or none.');
  end if;
  if p_type <> 'none' and (nullif(trim(p_no), '') is null or p_sched is null) then
    perform private.fail('TRAVEL_DETAILS_REQUIRED', 'Train/flight number and scheduled time are required.');
  end if;
end $$;

create or replace function private.resolve_point(p_place_id uuid, p_lat float8, p_lng float8,
                                                 out lat float8, out lng float8, out cluster text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_place_id is not null then
    select p.lat, p.lng, p.cluster_key into lat, lng, cluster from public.places p where p.id = p_place_id;
    if not found then perform private.fail('BAD_PLACE', 'Unknown place.'); end if;
  else
    if p_lat is null or p_lng is null then perform private.fail('BAD_LOCATION', 'Give a place or lat/lng.'); end if;
    lat := p_lat; lng := p_lng; cluster := private.cluster_for(p_lat, p_lng);
    if cluster is null then perform private.fail('UNKNOWN_AREA', 'Location is not near a supported place.'); end if;
  end if;
end $$;

-- ===================== RPCs =====================

create or replace function public.create_trip(payload jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_uid();
  v_gender text;
  o record; d record;
  v_dir text := payload->>'direction';
  v_ws timestamptz := (payload->>'window_start')::timestamptz;
  v_we timestamptz := (payload->>'window_end')::timestamptz;
  v_vehicle text := coalesce(payload->>'vehicle', 'sedan');
  v_cap jsonb;
  v_seats_total int; v_bags_total int;
  v_seats int := coalesce((payload->>'seats')::int, 1);
  v_bags int := coalesce((payload->>'bags')::int, 0);
  v_pref text := coalesce(payload->>'gender_pref', 'any');
  v_ttype text := coalesce(payload->>'travel_type', 'none');
  v_tno text := upper(nullif(trim(payload->>'travel_no'), ''));
  v_sched timestamptz := (payload->>'scheduled_time')::timestamptz;
  v_tdate date;
  v_trip uuid;
begin
  select gender into v_gender from public.profiles where id = v_uid;
  if not found then perform private.fail('NO_PROFILE', 'Profile missing.'); end if;
  if v_dir is null or v_dir not in ('to_hub', 'from_hub') then
    perform private.fail('BAD_DIRECTION', 'direction must be to_hub or from_hub.');
  end if;
  if v_ws is null or v_we is null or v_we <= v_ws then
    perform private.fail('BAD_WINDOW', 'window_end must be after window_start.');
  end if;
  if v_we <= now() then perform private.fail('WINDOW_PAST', 'Time window is in the past.'); end if;
  v_cap := private.cfg('vehicle_capacities') -> v_vehicle;
  if v_cap is null then perform private.fail('BAD_VEHICLE', 'Unknown vehicle.'); end if;
  v_seats_total := coalesce((payload->>'seats_total')::int, (v_cap->>'seats')::int);
  v_bags_total := coalesce((payload->>'bags_total')::int, (v_cap->>'bags')::int);
  if v_seats_total < 1 or v_seats_total > (v_cap->>'seats')::int or v_bags_total < 0 or v_bags_total > (v_cap->>'bags')::int then
    perform private.fail('OVER_CAPACITY', 'Seats/bags exceed vehicle capacity.');
  end if;
  if v_seats < 1 or v_seats > v_seats_total or v_bags < 0 or v_bags > v_bags_total then
    perform private.fail('OVER_CAPACITY', 'Your seats/bags exceed the trip capacity.');
  end if;
  if v_pref not in ('any', 'same') then perform private.fail('BAD_GENDER_PREF', 'gender_pref must be any or same.'); end if;
  if v_pref = 'same' and v_gender = 'undisclosed' then
    perform private.fail('GENDER_REQUIRED', 'Set your gender in your profile to host a same-gender trip.');
  end if;
  perform private.check_travel(v_ttype, v_tno, v_sched);
  v_tdate := case when v_ttype = 'none' then null
                  else coalesce((payload->>'travel_date')::date, (v_sched at time zone 'Asia/Kolkata')::date) end;

  select * into o from private.resolve_point((payload->>'origin_place_id')::uuid,
    (payload->>'origin_lat')::float8, (payload->>'origin_lng')::float8);
  select * into d from private.resolve_point((payload->>'dest_place_id')::uuid,
    (payload->>'dest_lat')::float8, (payload->>'dest_lng')::float8);
  if o.cluster = d.cluster then perform private.fail('SAME_AREA', 'Origin and destination are in the same area.'); end if;

  insert into public.trips (host_id, origin_place_id, dest_place_id, origin_lat, origin_lng, dest_lat, dest_lng,
    route_key, direction, date, window_start, window_end, vehicle, seats_total, bags_total, gender_pref,
    auto_approve, pickup_point)
  values (v_uid, (payload->>'origin_place_id')::uuid, (payload->>'dest_place_id')::uuid, o.lat, o.lng, d.lat, d.lng,
    o.cluster || '->' || d.cluster, v_dir, (v_ws at time zone 'Asia/Kolkata')::date, v_ws, v_we, v_vehicle,
    v_seats_total, v_bags_total, v_pref, coalesce((payload->>'auto_approve')::boolean, false),
    nullif(trim(payload->>'pickup_point'), ''))
  returning id into v_trip;

  insert into public.trip_members (trip_id, user_id, role, status, seats, bags, travel_type, travel_no, travel_date,
    scheduled_time, window_start, window_end)
  values (v_trip, v_uid, 'host', 'approved', v_seats, v_bags, v_ttype, v_tno, v_tdate, v_sched, v_ws, v_we);

  return v_trip;
end $$;

create or replace function public.request_join(
  p_trip_id uuid, p_seats int default 1, p_bags int default 0, p_travel_type text default 'none',
  p_travel_no text default null, p_travel_date date default null, p_scheduled_time timestamptz default null,
  p_window_start timestamptz default null, p_window_end timestamptz default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_uid();
  v_trip public.trips;
  v_m public.trip_members;
  v_used record;
  v_ws timestamptz; v_we timestamptz;
  v_tno text := upper(nullif(trim(p_travel_no), ''));
  v_status text;
  v_id uuid;
  v_key text := private.now_key();
begin
  select * into v_trip from public.trips where id = p_trip_id for update;
  if not found then perform private.fail('TRIP_NOT_FOUND', 'Trip not found.'); end if;
  select * into v_m from public.trip_members where trip_id = p_trip_id and user_id = v_uid;
  if found and v_m.status not in ('declined', 'left', 'removed') then
    perform private.fail('ALREADY_MEMBER', 'You already requested or joined this trip.');
  end if;
  if v_trip.status <> 'open' then perform private.fail('TRIP_NOT_OPEN', 'This trip is not accepting requests.'); end if;
  if p_seats < 1 or p_bags < 0 then perform private.fail('BAD_REQUEST', 'Seats must be >= 1 and bags >= 0.'); end if;
  select * into v_used from private.capacity_used(p_trip_id);
  if v_used.seats + p_seats > v_trip.seats_total then perform private.fail('TRIP_FULL', 'Not enough seats left.'); end if;
  if v_used.bags + p_bags > v_trip.bags_total then perform private.fail('NO_LUGGAGE_SPACE', 'Not enough luggage space left.'); end if;
  if not coalesce(private.gender_compatible(p_trip_id, v_uid), false) then
    perform private.fail('GENDER_MISMATCH', 'Gender preference does not match this trip.');
  end if;
  v_ws := coalesce(p_window_start, v_trip.window_start);
  v_we := coalesce(p_window_end, v_trip.window_end);
  if v_we <= v_ws or v_ws >= v_trip.window_end or v_we <= v_trip.window_start then
    perform private.fail('WINDOW_MISMATCH', 'Your time window does not overlap this trip.');
  end if;
  perform private.check_travel(coalesce(p_travel_type, 'none'), v_tno, p_scheduled_time);
  v_status := case when v_trip.auto_approve then 'approved' else 'pending' end;

  if v_m.id is not null then
    update public.trip_members set role = 'member', status = v_status, seats = p_seats, bags = p_bags,
      travel_type = coalesce(p_travel_type, 'none'), travel_no = v_tno,
      travel_date = case when coalesce(p_travel_type, 'none') = 'none' then null
                         else coalesce(p_travel_date, (p_scheduled_time at time zone 'Asia/Kolkata')::date) end,
      scheduled_time = p_scheduled_time, latest_delay_min = 0, travel_status = 'ok',
      window_start = v_ws, window_end = v_we
    where id = v_m.id returning id into v_id;
  else
    insert into public.trip_members (trip_id, user_id, role, status, seats, bags, travel_type, travel_no, travel_date,
      scheduled_time, window_start, window_end)
    values (p_trip_id, v_uid, 'member', v_status, p_seats, p_bags, coalesce(p_travel_type, 'none'), v_tno,
      case when coalesce(p_travel_type, 'none') = 'none' then null
           else coalesce(p_travel_date, (p_scheduled_time at time zone 'Asia/Kolkata')::date) end,
      p_scheduled_time, v_ws, v_we)
    returning id into v_id;
  end if;

  if v_status = 'approved' then
    perform private.refresh_fill(p_trip_id);
    perform private.notify(array[v_uid], p_trip_id, 'approved', jsonb_build_object('member_id', v_id), v_id || ':' || v_key);
  end if;
  perform private.notify(array[v_trip.host_id], p_trip_id, 'join_request',
    jsonb_build_object('member_id', v_id, 'requester_id', v_uid, 'auto_approved', v_status = 'approved'),
    v_id || ':' || v_key);
  return v_id;
end $$;

create or replace function public.respond_join(p_member_id uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_uid();
  v_trip_id uuid;
  v_trip public.trips;
  v_m public.trip_members;
  v_used record;
  v_key text := private.now_key();
begin
  select trip_id into v_trip_id from public.trip_members where id = p_member_id;
  if not found then perform private.fail('MEMBER_NOT_FOUND', 'Request not found.'); end if;
  select * into v_trip from public.trips where id = v_trip_id for update;
  if v_trip.host_id <> v_uid then perform private.fail('NOT_HOST', 'Only the host can respond to requests.'); end if;
  select * into v_m from public.trip_members where id = p_member_id for update;
  if v_m.status <> 'pending' then perform private.fail('NOT_PENDING', 'This request was already handled.'); end if;

  if p_approve then
    if v_trip.status <> 'open' then perform private.fail('TRIP_NOT_OPEN', 'Trip is not open.'); end if;
    select * into v_used from private.capacity_used(v_trip.id);
    if v_used.seats + v_m.seats > v_trip.seats_total then perform private.fail('TRIP_FULL', 'Not enough seats left.'); end if;
    if v_used.bags + v_m.bags > v_trip.bags_total then perform private.fail('NO_LUGGAGE_SPACE', 'Not enough luggage space left.'); end if;
    if not coalesce(private.gender_compatible(v_trip.id, v_m.user_id), false) then
      perform private.fail('GENDER_MISMATCH', 'Gender preference no longer matches.');
    end if;
    update public.trip_members set status = 'approved' where id = p_member_id;
    perform private.refresh_fill(v_trip.id);
    perform private.notify(array[v_m.user_id], v_trip.id, 'approved', jsonb_build_object('member_id', p_member_id),
      p_member_id || ':' || v_key);
  else
    update public.trip_members set status = 'declined' where id = p_member_id;
    perform private.notify(array[v_m.user_id], v_trip.id, 'declined', jsonb_build_object('member_id', p_member_id),
      p_member_id || ':' || v_key);
  end if;
end $$;

create or replace function public.leave_trip(p_trip_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_uid();
  v_trip public.trips;
  v_m public.trip_members;
  v_new public.trip_members;
  v_others uuid[];
  v_key text := private.now_key();
begin
  select * into v_trip from public.trips where id = p_trip_id for update;
  if not found then perform private.fail('TRIP_NOT_FOUND', 'Trip not found.'); end if;
  select * into v_m from public.trip_members where trip_id = p_trip_id and user_id = v_uid for update;
  if not found or v_m.status not in ('pending', 'approved', 'needs_regroup') then
    perform private.fail('NOT_MEMBER', 'You are not on this trip.');
  end if;
  if v_trip.status not in ('open', 'full', 'confirmed') then
    perform private.fail('TRIP_LOCKED', 'This trip can no longer be left.');
  end if;

  update public.trip_members set status = 'left' where id = v_m.id;

  if v_m.role = 'host' then
    select * into v_new from public.trip_members
    where trip_id = p_trip_id and status = 'approved' and user_id <> v_uid
    order by created_at limit 1;
    if found then
      update public.trip_members set role = 'member' where id = v_m.id;
      update public.trip_members set role = 'host' where id = v_new.id;
      update public.trips set host_id = v_new.user_id where id = p_trip_id;
      perform private.refresh_fill(p_trip_id);
      select array_agg(user_id) into v_others from public.trip_members
      where trip_id = p_trip_id and status = 'approved';
      perform private.notify(v_others, p_trip_id, 'member_left',
        jsonb_build_object('left_user_id', v_uid, 'new_host_id', v_new.user_id), v_m.id || ':' || v_key);
    else
      update public.trips set status = 'cancelled' where id = p_trip_id;
      select array_agg(user_id) into v_others from public.trip_members
      where trip_id = p_trip_id and status in ('pending', 'needs_regroup');
      update public.trip_members set status = 'declined' where trip_id = p_trip_id and status = 'pending';
      perform private.notify(coalesce(v_others, '{}'), p_trip_id, 'cancelled', '{}'::jsonb, p_trip_id || ':' || v_key);
    end if;
  else
    perform private.refresh_fill(p_trip_id);
    if v_m.status = 'approved' then
      perform private.notify(array[v_trip.host_id], p_trip_id, 'member_left',
        jsonb_build_object('left_user_id', v_uid), v_m.id || ':' || v_key);
    end if;
  end if;
end $$;

create or replace function public.cancel_trip(p_trip_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_uid();
  v_trip public.trips;
  v_others uuid[];
begin
  select * into v_trip from public.trips where id = p_trip_id for update;
  if not found then perform private.fail('TRIP_NOT_FOUND', 'Trip not found.'); end if;
  if v_trip.host_id <> v_uid then perform private.fail('NOT_HOST', 'Only the host can cancel.'); end if;
  if v_trip.status not in ('open', 'full', 'confirmed') then
    perform private.fail('TRIP_LOCKED', 'This trip can no longer be cancelled.');
  end if;
  update public.trips set status = 'cancelled' where id = p_trip_id;
  select array_agg(user_id) into v_others from public.trip_members
  where trip_id = p_trip_id and user_id <> v_uid and status in ('pending', 'approved', 'needs_regroup');
  update public.trip_members set status = 'declined' where trip_id = p_trip_id and status = 'pending';
  perform private.notify(coalesce(v_others, '{}'), p_trip_id, 'cancelled', '{}'::jsonb, p_trip_id::text);
end $$;

-- Equal split rounded to Rs 1; remainder goes to the host. Returns {member_id: amount}.
create or replace function private.equal_split(p_trip_id uuid, p_total int) returns jsonb
language sql stable security definer set search_path = '' as $$
  with m as (select id, role from public.trip_members where trip_id = p_trip_id and status = 'approved'),
       n as (select count(*)::int as n from m)
  select jsonb_object_agg(m.id, (p_total / n.n) + case when m.role = 'host' then p_total - (p_total / n.n) * n.n else 0 end)
  from m, n;
$$;

-- split: optional {"<member_id>": amount} covering exactly the approved members and summing to total.
create or replace function public.submit_settlement(p_trip_id uuid, p_total int, p_provider text,
                                                    p_vehicle text default null, p_split jsonb default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_uid();
  v_trip public.trips;
  v_split jsonb;
  v_ids text[];
  v_keys text[];
  v_sum bigint;
  v_vehicle text;
  v_at timestamptz;
  r record;
begin
  select * into v_trip from public.trips where id = p_trip_id for update;
  if not found then perform private.fail('TRIP_NOT_FOUND', 'Trip not found.'); end if;
  if v_trip.host_id <> v_uid then perform private.fail('NOT_HOST', 'Only the host can submit the fare.'); end if;
  if v_trip.status <> 'awaiting_settlement' then
    perform private.fail('NOT_AWAITING_SETTLEMENT', 'This trip is not waiting for settle-up.');
  end if;
  if exists (select 1 from public.settlements where trip_id = p_trip_id) then
    perform private.fail('ALREADY_SUBMITTED', 'Fare already submitted.');
  end if;
  if p_total is null or p_total <= 0 or p_total > 100000 then
    perform private.fail('BAD_TOTAL', 'Total must be between 1 and 100000.');
  end if;
  if p_provider not in ('uber', 'ola', 'rapido', 'maya', 'red_taxi', 'other') then
    perform private.fail('BAD_PROVIDER', 'Unknown provider.');
  end if;
  v_vehicle := coalesce(p_vehicle, v_trip.vehicle);
  if v_vehicle not in ('hatchback', 'sedan', 'suv', 'innova') then perform private.fail('BAD_VEHICLE', 'Unknown vehicle.'); end if;

  select array_agg(id::text order by id::text) into v_ids from public.trip_members where trip_id = p_trip_id and status = 'approved';
  if p_split is null then
    v_split := private.equal_split(p_trip_id, p_total);
  else
    if jsonb_typeof(p_split) <> 'object' then perform private.fail('SPLIT_MISMATCH', 'split must be an object.'); end if;
    select array_agg(k order by k) into v_keys from jsonb_object_keys(p_split) k;
    if v_keys is distinct from v_ids then
      perform private.fail('SPLIT_MISMATCH', 'Split must list every approved member exactly once.');
    end if;
    if exists (select 1 from jsonb_each(p_split) e
               where case when jsonb_typeof(e.value) <> 'number' then true
                          else (e.value)::numeric < 0 or (e.value)::numeric <> trunc((e.value)::numeric) end) then
      perform private.fail('SPLIT_MISMATCH', 'Split amounts must be whole rupees >= 0.');
    end if;
    select sum((e.value)::numeric)::bigint into v_sum from jsonb_each(p_split) e;
    if v_sum <> p_total then perform private.fail('SPLIT_MISMATCH', 'Split must add up to the total.'); end if;
    v_split := p_split;
  end if;

  for r in select m.id, m.user_id, m.role, (v_split ->> m.id::text)::int as amount
           from public.trip_members m where m.trip_id = p_trip_id and m.status = 'approved' loop
    insert into public.settlements (trip_id, member_id, amount, status)
    values (p_trip_id, r.id, r.amount, case when r.role = 'host' or r.amount = 0 then 'confirmed' else 'pending' end);
    if r.role <> 'host' and r.amount > 0 then
      perform private.notify(array[r.user_id], p_trip_id, 'settle_up', jsonb_build_object('amount', r.amount), r.id::text);
    end if;
  end loop;

  v_at := coalesce(v_trip.leave_at, v_trip.window_start);
  insert into public.fare_reports (trip_id, route_key, provider, vehicle, amount, travelled_at, daypart, daytype, source, created_by)
  values (p_trip_id, v_trip.route_key, p_provider, v_vehicle, p_total, v_at, private.daypart(v_at), private.daytype(v_at),
          'settle_up', v_uid);

  if not exists (select 1 from public.settlements where trip_id = p_trip_id and status <> 'confirmed') then
    update public.trips set status = 'settled' where id = p_trip_id;
  end if;
end $$;

create or replace function public.mark_paid(p_settlement_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_uid();
  v_s public.settlements;
  v_member_user uuid;
  v_host uuid;
begin
  select * into v_s from public.settlements where id = p_settlement_id for update;
  if not found then perform private.fail('SETTLEMENT_NOT_FOUND', 'Settlement not found.'); end if;
  select user_id into v_member_user from public.trip_members where id = v_s.member_id;
  if v_member_user <> v_uid then perform private.fail('NOT_YOUR_SETTLEMENT', 'This is not your payment.'); end if;
  if v_s.status <> 'pending' then return; end if;
  update public.settlements set status = 'marked_paid' where id = p_settlement_id;
  select host_id into v_host from public.trips where id = v_s.trip_id;
  perform private.notify(array[v_host], v_s.trip_id, 'payment',
    jsonb_build_object('settlement_id', p_settlement_id, 'payer_id', v_uid, 'amount', v_s.amount, 'state', 'marked_paid'),
    p_settlement_id || ':marked');
end $$;

create or replace function public.confirm_paid(p_settlement_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_uid();
  v_s public.settlements;
  v_trip public.trips;
  v_member_user uuid;
begin
  select * into v_s from public.settlements where id = p_settlement_id;
  if not found then perform private.fail('SETTLEMENT_NOT_FOUND', 'Settlement not found.'); end if;
  select * into v_trip from public.trips where id = v_s.trip_id for update;
  if v_trip.host_id <> v_uid then perform private.fail('NOT_HOST', 'Only the host can confirm payments.'); end if;
  select * into v_s from public.settlements where id = p_settlement_id for update;
  if v_s.status = 'confirmed' then return; end if;
  update public.settlements set status = 'confirmed' where id = p_settlement_id;
  select user_id into v_member_user from public.trip_members where id = v_s.member_id;
  perform private.notify(array[v_member_user], v_s.trip_id, 'payment',
    jsonb_build_object('settlement_id', p_settlement_id, 'amount', v_s.amount, 'state', 'confirmed'),
    p_settlement_id || ':confirmed');
  if not exists (select 1 from public.settlements where trip_id = v_s.trip_id and status <> 'confirmed') then
    update public.trips set status = 'settled' where id = v_s.trip_id and status = 'awaiting_settlement';
  end if;
end $$;

create or replace function public.register_push_token(p_token text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := private.require_uid();
begin
  if p_token is null or p_token !~ '^Expo(nent)?PushToken\[[^\]]+\]$' then
    perform private.fail('BAD_TOKEN', 'Not an Expo push token.');
  end if;
  insert into public.push_tokens (user_id, expo_token) values (v_uid, p_token)
  on conflict (expo_token) do update set user_id = excluded.user_id;
end $$;

-- Lock down: helpers are internal; RPCs are for signed-in users only.
revoke all on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_approved_member(uuid), private.is_any_member(uuid), private.is_trip_host(uuid)
  to authenticated;
revoke all on function public.create_trip(jsonb), public.request_join(uuid, int, int, text, text, date, timestamptz, timestamptz, timestamptz),
  public.respond_join(uuid, boolean), public.leave_trip(uuid), public.cancel_trip(uuid),
  public.submit_settlement(uuid, int, text, text, jsonb), public.mark_paid(uuid), public.confirm_paid(uuid),
  public.register_push_token(text) from public, anon;
grant execute on function public.create_trip(jsonb), public.request_join(uuid, int, int, text, text, date, timestamptz, timestamptz, timestamptz),
  public.respond_join(uuid, boolean), public.leave_trip(uuid), public.cancel_trip(uuid),
  public.submit_settlement(uuid, int, text, text, jsonb), public.mark_paid(uuid), public.confirm_paid(uuid),
  public.register_push_token(text) to authenticated;
