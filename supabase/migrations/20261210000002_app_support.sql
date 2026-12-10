-- App needs: rider first names before joining, hide-profile, and autos on the VIT <-> Katpadi run.

-- ===================== Hide profile =====================

alter table public.profiles add column hide_profile boolean not null default false;
grant update (hide_profile) on public.profiles to authenticated;

-- Two people know each other when they ride together, or one hosts a trip the other rides on or asked to join.
create function private.knows(p_viewer uuid, p_other uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(p_viewer = p_other, false) or exists (
    select 1 from public.trip_members a join public.trip_members b on b.trip_id = a.trip_id
    where a.user_id = p_viewer and b.user_id = p_other
      and a.status in ('pending', 'approved', 'needs_regroup') and b.status in ('pending', 'approved', 'needs_regroup')
      and ((a.status = 'approved' and b.status = 'approved') or a.role = 'host' or b.role = 'host'));
$$;
revoke all on function private.knows(uuid, uuid) from public, anon;
grant execute on function private.knows(uuid, uuid) to authenticated; -- a view runs functions as the caller

create or replace view public.public_profiles with (security_invoker = false) as
  select p.id,
         case when h.hidden then 'VIT student' else p.full_name end as full_name,
         p.gender,
         case when h.hidden then null else p.avatar_url end as avatar_url
  from public.profiles p
  cross join lateral (select p.hide_profile and not private.knows((select auth.uid()), p.id) as hidden) h;

-- Who is already on a trip, before joining: no user id, travel, phone or UPI. Same visibility as the trips policy.
create function public.trip_riders(p_trip_ids uuid[])
returns table (trip_id uuid, first_name text, gender text, role text, seats int)
language sql stable security definer set search_path = '' as $$
  select m.trip_id,
         case when p.hide_profile and not private.knows((select auth.uid()), p.id) then 'VIT student'
              else split_part(coalesce(nullif(trim(p.full_name), ''), 'Someone'), ' ', 1) end,
         p.gender, m.role, m.seats
  from public.trip_members m
  join public.trips t on t.id = m.trip_id
  join public.profiles p on p.id = m.user_id
  where m.trip_id = any(p_trip_ids)
    and m.status = 'approved'
    and (t.status in ('open', 'full', 'confirmed') or private.is_any_member(t.id))
  order by m.trip_id, m.role = 'host' desc, m.created_at, m.id;
$$;
revoke all on function public.trip_riders(uuid[]) from public, anon;
grant execute on function public.trip_riders(uuid[]) to authenticated;

-- ===================== Autos =====================

alter table public.trips drop constraint trips_vehicle_check,
  add constraint trips_vehicle_check check (vehicle in ('auto', 'hatchback', 'sedan', 'suv', 'innova'));
alter table public.tariffs drop constraint tariffs_vehicle_check,
  add constraint tariffs_vehicle_check check (vehicle in ('auto', 'hatchback', 'sedan', 'suv', 'innova'));
alter table public.fare_reports drop constraint fare_reports_vehicle_check,
  add constraint fare_reports_vehicle_check check (vehicle in ('auto', 'hatchback', 'sedan', 'suv', 'innova'));

update public.app_config set value = value || '{"auto":{"seats":3,"bags":2}}' where key = 'vehicle_capacities';
update public.app_config set value = value || '{"auto":15}' where key = 'default_per_km';
insert into public.tariffs (provider, vehicle, route_key, package_price, source_note) values
  ('other', 'auto', 'VIT->KPD', 150, 'rough estimate, not a quoted tariff'),
  ('other', 'auto', 'KPD->VIT', 150, 'rough estimate, not a quoted tariff');

-- Unchanged except for the AUTO_ROUTE check.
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
  if v_vehicle = 'auto' and o.cluster || '->' || d.cluster not in ('VIT->KPD', 'KPD->VIT') then
    perform private.fail('AUTO_ROUTE', 'Autos only run between VIT and Katpadi.');
  end if;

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

-- Unchanged except that the vehicle list now comes from app_config.vehicle_capacities.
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
  if private.cfg('vehicle_capacities') -> v_vehicle is null then perform private.fail('BAD_VEHICLE', 'Unknown vehicle.'); end if;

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
