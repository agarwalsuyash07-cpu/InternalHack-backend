-- Trip merge suggestions, route watches, 1-tap host transfer, live day counts.

-- Statuses, alert types, config.
alter table public.trips drop constraint trips_status_check,
  add constraint trips_status_check check (status in ('open', 'full', 'confirmed', 'completed',
    'awaiting_settlement', 'settled', 'cancelled', 'merged'));
alter table public.trips add column merged_into uuid references public.trips (id);

alter table public.alerts drop constraint alerts_type_check,
  add constraint alerts_type_check check (type in ('delay', 'regroup', 'schedule_change', 'join_request', 'approved',
    'declined', 'settle_up', 'payment', 'cancelled', 'member_left', 'merge_suggested', 'merged', 'route_match'));

insert into public.app_config (key, value) values ('merge_buffer_min', '30') on conflict (key) do nothing;

-- 1-tap host transfer: the host may name the next host; otherwise the earliest approved rider takes over.
-- Dropped first: create or replace with a new argument list would add an overload and break 1-argument calls.
drop function public.leave_trip(uuid);

create function public.leave_trip(p_trip_id uuid, p_new_host_id uuid default null) returns void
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
  if p_new_host_id is not null and v_m.role <> 'host' then
    perform private.fail('NOT_HOST', 'Only the host can hand over the trip.');
  end if;
  if v_trip.status not in ('open', 'full', 'confirmed') then
    perform private.fail('TRIP_LOCKED', 'This trip can no longer be left.');
  end if;

  if v_m.role = 'host' then
    select * into v_new from public.trip_members
    where trip_id = p_trip_id and status = 'approved' and user_id <> v_uid
      and (p_new_host_id is null or user_id = p_new_host_id)
    order by created_at limit 1;
    if not found and p_new_host_id is not null then
      perform private.fail('BAD_NEW_HOST', 'Pick a rider who is already on this trip.');
    end if;
  end if;

  update public.trip_members set status = 'left' where id = v_m.id;

  if v_m.role = 'host' then
    if v_new.id is not null then
      update public.trip_members set role = 'member' where id = v_m.id;
      update public.trip_members set role = 'host' where id = v_new.id;
      update public.trips set host_id = v_new.user_id where id = p_trip_id;
      perform private.refresh_fill(p_trip_id);
      select array_agg(user_id) into v_others from public.trip_members
      where trip_id = p_trip_id and status = 'approved';
      perform private.notify(v_others, p_trip_id, 'member_left',
        jsonb_build_object('left_user_id', v_uid, 'new_host_id', v_new.user_id, 'variant', 'host',
          'new_host_name', (select split_part(coalesce(nullif(trim(full_name), ''), 'Someone'), ' ', 1)
                            from public.profiles where id = v_new.user_id)),
        v_m.id || ':' || v_key);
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

-- Merge suggestions: one row per trip pair; both hosts must accept.
create table public.merge_proposals (
  id uuid primary key default gen_random_uuid(),
  keep_trip_id uuid not null references public.trips (id) on delete cascade,
  drop_trip_id uuid not null references public.trips (id) on delete cascade,
  keep_ok boolean not null default false,
  drop_ok boolean not null default false,
  status text not null default 'pending' check (status in ('pending', 'merged', 'declined', 'invalid')),
  created_at timestamptz not null default now()
);
create unique index merge_proposals_pair_idx on public.merge_proposals
  (least(keep_trip_id, drop_trip_id), greatest(keep_trip_id, drop_trip_id));
create index merge_proposals_drop_idx on public.merge_proposals (drop_trip_id);

-- The one place the merge rules live: checked when suggesting and again when the second host accepts.
create or replace function private.merge_fits(p_keep uuid, p_drop uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select k.status = 'open' and d.status = 'open' and k.id <> d.id
      and k.route_key = d.route_key and k.direction = d.direction
      and abs(extract(epoch from coalesce(k.leave_at, k.window_start + (k.window_end - k.window_start) / 2)
                               - coalesce(d.leave_at, d.window_start + (d.window_end - d.window_start) / 2)))
          <= coalesce((private.cfg('merge_buffer_min') #>> '{}')::int, 30) * 60
      and private.haversine_m(k.origin_lat, k.origin_lng, d.origin_lat, d.origin_lng)
          <= coalesce((private.cfg('origin_radius_m') #>> '{}')::int, 2000)
      and ku.seats + du.seats <= k.seats_total and ku.bags + du.bags <= k.bags_total
      and not exists (
        select 1 from public.trip_members a join public.trip_members b on b.user_id = a.user_id
        where a.trip_id = k.id and b.trip_id = d.id
          and a.status in ('pending', 'approved', 'needs_regroup') and b.status in ('pending', 'approved', 'needs_regroup'))
      and not exists (
        select 1 from public.trip_members m
        where m.trip_id = d.id and m.status = 'approved' and not coalesce(private.gender_compatible(k.id, m.user_id), false))
      -- gender_compatible checks the kept trip's rule; the dropped trip's own same-gender rule must hold too.
      and (d.gender_pref = 'any' or not exists (
        select 1 from public.trip_members m join public.profiles p on p.id = m.user_id
        join public.profiles dh on dh.id = d.host_id
        where m.trip_id = k.id and m.status = 'approved' and p.gender is distinct from dh.gender))
    from public.trips k, public.trips d, private.capacity_used(p_keep) ku, private.capacity_used(p_drop) du
    where k.id = p_keep and d.id = p_drop), false);
$$;

-- Called by the worker after a trip is created: suggests at most one merge, the nearest in time that fits.
create or replace function private.propose_merges(p_trip_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  t public.trips;
  o record;
  v_used int;
  v_keep uuid;
  v_drop uuid;
  v_id uuid;
begin
  select * into t from public.trips where id = p_trip_id;
  if not found or t.status <> 'open' then return; end if;
  v_used := (private.capacity_used(t.id)).seats;
  for o in
    select x.id, x.host_id, x.created_at, (private.capacity_used(x.id)).seats as used
    from public.trips x
    where x.id <> t.id and x.status = 'open' and x.route_key = t.route_key and x.direction = t.direction
      and x.date between t.date - 1 and t.date + 1
    order by abs(extract(epoch from coalesce(x.leave_at, x.window_start + (x.window_end - x.window_start) / 2)
                                  - coalesce(t.leave_at, t.window_start + (t.window_end - t.window_start) / 2))), x.id
  loop
    -- The trip with more riders survives; on a tie, the older one.
    if o.used > v_used or (o.used = v_used and o.created_at <= t.created_at) then
      v_keep := o.id; v_drop := t.id;
    else
      v_keep := t.id; v_drop := o.id;
    end if;
    continue when not private.merge_fits(v_keep, v_drop);
    insert into public.merge_proposals (keep_trip_id, drop_trip_id) values (v_keep, v_drop)
    on conflict do nothing returning id into v_id;
    if v_id is not null then
      -- One key per host: notify() dedupes on type + key, so a shared key would drop the second alert.
      perform private.notify(array[t.host_id], t.id, 'merge_suggested',
        jsonb_build_object('proposal_id', v_id, 'other_host_id', o.host_id), v_id || ':' || t.id);
      perform private.notify(array[o.host_id], o.id, 'merge_suggested',
        jsonb_build_object('proposal_id', v_id, 'other_host_id', t.host_id), v_id || ':' || o.id);
    end if;
    return;
  end loop;
end $$;

-- A host accepts or declines. Returns pending | merged | declined | invalid.
create or replace function public.respond_merge(p_proposal_id uuid, p_accept boolean) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_uid();
  v_p public.merge_proposals;
  v_keep public.trips;
  v_drop public.trips;
  v_users uuid[];
begin
  select * into v_p from public.merge_proposals where id = p_proposal_id;
  if not found then perform private.fail('PROPOSAL_NOT_FOUND', 'Merge suggestion not found.'); end if;
  -- Trips before the proposal, in id order, so concurrent answers can't deadlock.
  perform 1 from public.trips where id in (v_p.keep_trip_id, v_p.drop_trip_id) order by id for update;
  select * into v_p from public.merge_proposals where id = p_proposal_id for update;
  select * into v_keep from public.trips where id = v_p.keep_trip_id;
  select * into v_drop from public.trips where id = v_p.drop_trip_id;
  if v_uid not in (v_keep.host_id, v_drop.host_id) then
    perform private.fail('NOT_HOST', 'Only the two hosts can answer a merge suggestion.');
  end if;
  if v_p.status <> 'pending' then perform private.fail('PROPOSAL_CLOSED', 'This merge suggestion is closed.'); end if;

  if not p_accept then
    update public.merge_proposals set status = 'declined' where id = v_p.id;
    if v_uid = v_keep.host_id then
      perform private.notify(array[v_drop.host_id], v_drop.id, 'merge_suggested',
        jsonb_build_object('variant', 'declined', 'proposal_id', v_p.id, 'other_host_id', v_uid), v_p.id || ':declined');
    else
      perform private.notify(array[v_keep.host_id], v_keep.id, 'merge_suggested',
        jsonb_build_object('variant', 'declined', 'proposal_id', v_p.id, 'other_host_id', v_uid), v_p.id || ':declined');
    end if;
    return 'declined';
  end if;

  -- Returned, not raised: raising would roll back the status change.
  if not private.merge_fits(v_keep.id, v_drop.id) then
    update public.merge_proposals set status = 'invalid' where id = v_p.id;
    perform private.notify(array[v_keep.host_id], v_keep.id, 'merge_suggested',
      jsonb_build_object('variant', 'invalid', 'proposal_id', v_p.id), v_p.id || ':invalid:' || v_keep.id);
    perform private.notify(array[v_drop.host_id], v_drop.id, 'merge_suggested',
      jsonb_build_object('variant', 'invalid', 'proposal_id', v_p.id), v_p.id || ':invalid:' || v_drop.id);
    return 'invalid';
  end if;

  update public.merge_proposals
  set keep_ok = keep_ok or v_uid = v_keep.host_id, drop_ok = drop_ok or v_uid = v_drop.host_id
  where id = v_p.id returning * into v_p;
  if not (v_p.keep_ok and v_p.drop_ok) then return 'pending'; end if;

  -- Move the dropped trip's riders in, keeping their own windows. The inserts fire join_requested, so the agent
  -- re-plans the kept trip and can still regroup anyone who no longer fits.
  insert into public.trip_members (trip_id, user_id, role, status, seats, bags, travel_type, travel_no, travel_date,
    scheduled_time, latest_delay_min, travel_status, window_start, window_end)
  select v_keep.id, m.user_id, 'member', 'approved', m.seats, m.bags, m.travel_type, m.travel_no, m.travel_date,
    m.scheduled_time, m.latest_delay_min, m.travel_status, m.window_start, m.window_end
  from public.trip_members m where m.trip_id = v_drop.id and m.status = 'approved'
  on conflict (trip_id, user_id) do update set role = 'member', status = 'approved', seats = excluded.seats,
    bags = excluded.bags, travel_type = excluded.travel_type, travel_no = excluded.travel_no,
    travel_date = excluded.travel_date, scheduled_time = excluded.scheduled_time,
    latest_delay_min = excluded.latest_delay_min, travel_status = excluded.travel_status,
    window_start = excluded.window_start, window_end = excluded.window_end;

  select array_agg(user_id) into v_users from public.trip_members where trip_id = v_drop.id and status = 'pending';
  update public.trip_members set status = 'declined' where trip_id = v_drop.id and status = 'pending';
  update public.trips set status = 'merged', merged_into = v_keep.id where id = v_drop.id;
  update public.merge_proposals set status = 'merged' where id = v_p.id;
  update public.merge_proposals set status = 'invalid'
  where status = 'pending' and v_drop.id in (keep_trip_id, drop_trip_id);
  perform private.refresh_fill(v_keep.id);

  perform private.notify(coalesce(v_users, '{}'), v_drop.id, 'declined', jsonb_build_object('variant', 'merged'),
    v_drop.id || ':merged');
  select array_agg(user_id) into v_users from public.trip_members where trip_id = v_keep.id and status = 'approved';
  perform private.notify(v_users, v_keep.id, 'merged', jsonb_build_object('proposal_id', v_p.id), v_p.id::text);
  return 'merged';
end $$;

-- Route watches: saved searches. Created by the worker's POST /watches; users list and delete their own.
create table public.route_watches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  origin_lat float8 not null,
  origin_lng float8 not null,
  origin_cluster text,
  dest_cluster text not null,
  date date not null,
  time timestamptz not null,
  flex_minutes int not null default 60 check (flex_minutes between 0 and 360),
  seats int not null default 1 check (seats between 1 and 6),
  bags int not null default 0 check (bags between 0 and 6),
  created_at timestamptz not null default now()
);
create index route_watches_match_idx on public.route_watches (date, dest_cluster);
create index route_watches_user_idx on public.route_watches (user_id);

-- Live day counts for the search screen: trips hosted and seats booked per IST day.
create or replace function public.trip_day_counts(p_route_key text default null, p_days int default 14)
returns table (day date, trips int, riders int, route_trips int, route_riders int, is_peak boolean)
language sql stable security definer set search_path = '' as $$
  with days as (
    select ((now() at time zone 'Asia/Kolkata')::date + g)::date as dy
    from generate_series(0, least(greatest(coalesce(p_days, 14), 1), 31) - 1) g
  ),
  active as (
    select t.date as dy, t.route_key as rk, u.seats as seats
    from public.trips t cross join lateral private.capacity_used(t.id) u
    where t.status in ('open', 'full', 'confirmed')
      and t.date between (select min(dy) from days) and (select max(dy) from days)
  )
  select d.dy,
         count(a.dy)::int,
         coalesce(sum(a.seats), 0)::int,
         (count(a.dy) filter (where a.rk = p_route_key))::int,
         coalesce(sum(a.seats) filter (where a.rk = p_route_key), 0)::int,
         coalesce(private.cfg('vacation_peak_dates'), '[]'::jsonb) ? d.dy::text
  from days d left join active a on a.dy = d.dy
  group by d.dy
  order by d.dy;
$$;

-- RLS and privileges.
alter table public.merge_proposals enable row level security;
alter table public.route_watches enable row level security;
revoke all on public.merge_proposals, public.route_watches from anon, authenticated;
grant select on public.merge_proposals to authenticated;
grant select, delete on public.route_watches to authenticated;

create policy merge_proposals_select_hosts on public.merge_proposals for select to authenticated
  using ((select private.is_trip_host(keep_trip_id)) or (select private.is_trip_host(drop_trip_id)));
create policy route_watches_select_own on public.route_watches for select to authenticated
  using (user_id = (select auth.uid()));
create policy route_watches_delete_own on public.route_watches for delete to authenticated
  using (user_id = (select auth.uid()));

revoke all on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_approved_member(uuid), private.is_any_member(uuid), private.is_trip_host(uuid)
  to authenticated;
revoke all on function public.leave_trip(uuid, uuid), public.respond_merge(uuid, boolean),
  public.trip_day_counts(text, int) from public, anon;
grant execute on function public.leave_trip(uuid, uuid), public.respond_merge(uuid, boolean),
  public.trip_day_counts(text, int) to authenticated;
