-- Row Level Security: enabled everywhere, default deny. Writes go through RPCs (security definer) or the worker.

-- Helpers run as definer so policies on trip_members don't recurse.
create or replace function private.is_approved_member(p_trip_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.trip_members m
    where m.trip_id = p_trip_id and m.user_id = (select auth.uid()) and m.status = 'approved'
  );
$$;

create or replace function private.is_any_member(p_trip_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.trip_members m
    where m.trip_id = p_trip_id and m.user_id = (select auth.uid())
  );
$$;

create or replace function private.is_trip_host(p_trip_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.trips t where t.id = p_trip_id and t.host_id = (select auth.uid()));
$$;

grant usage on schema private to authenticated;
revoke all on all functions in schema private from public, anon;
grant execute on function private.is_approved_member(uuid), private.is_any_member(uuid), private.is_trip_host(uuid)
  to authenticated;

-- Enable RLS on every table.
alter table public.profiles enable row level security;
alter table public.push_tokens enable row level security;
alter table public.places enable row level security;
alter table public.trips enable row level security;
alter table public.trip_members enable row level security;
alter table public.status_events enable row level security;
alter table public.api_usage enable row level security;
alter table public.tariffs enable row level security;
alter table public.fare_reports enable row level security;
alter table public.settlements enable row level security;
alter table public.alerts enable row level security;
alter table public.agent_events enable row level security;
alter table public.trip_state enable row level security;
alter table public.jobs enable row level security;
alter table public.app_config enable row level security;
alter table public.mock_travel_status enable row level security;

-- Table privileges: anon gets nothing; authenticated reads only; column-level updates where allowed.
revoke all on all tables in schema public from anon, authenticated;
grant select on public.profiles, public.places, public.trips, public.trip_members, public.tariffs,
  public.fare_reports, public.settlements, public.alerts, public.agent_events, public.app_config
  to authenticated;
grant update (full_name, avatar_url, gender, phone, upi_id, gender_pref) on public.profiles to authenticated;
grant update (pickup_point, auto_approve) on public.trips to authenticated;
grant update (read) on public.alerts to authenticated;

-- profiles: own row only (others via public_profiles / get_member_contacts).
create policy profiles_select_own on public.profiles for select to authenticated
  using (id = (select auth.uid()));
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- trips: discoverable ones plus any you belong to; host may update whitelisted columns.
create policy trips_select on public.trips for select to authenticated
  using (status in ('open', 'full', 'confirmed') or (select private.is_any_member(id)));
create policy trips_update_host on public.trips for update to authenticated
  using (host_id = (select auth.uid())) with check (host_id = (select auth.uid()));

-- trip_members: own rows, host sees all, approved members see non-pending rows.
create policy trip_members_select on public.trip_members for select to authenticated
  using (
    user_id = (select auth.uid())
    or (select private.is_trip_host(trip_id))
    or (status <> 'pending' and (select private.is_approved_member(trip_id)))
  );

create policy alerts_select_own on public.alerts for select to authenticated
  using (user_id = (select auth.uid()));
create policy alerts_update_own on public.alerts for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy agent_events_select_member on public.agent_events for select to authenticated
  using ((select private.is_approved_member(trip_id)));

create policy settlements_select_member on public.settlements for select to authenticated
  using ((select private.is_approved_member(trip_id)));

create policy places_select on public.places for select to authenticated using (true);
create policy tariffs_select on public.tariffs for select to authenticated using (true);
create policy fare_reports_select on public.fare_reports for select to authenticated using (true);
create policy app_config_select on public.app_config for select to authenticated using (true);
-- push_tokens, status_events, api_usage, trip_state, jobs, mock_travel_status: no policies (service role only).

-- Others' public fields only. Owned by postgres, so it reads past profiles RLS by design.
create view public.public_profiles with (security_invoker = false) as
  select id, full_name, gender, avatar_url from public.profiles;
revoke all on public.public_profiles from anon, authenticated;
grant select on public.public_profiles to authenticated;

-- Phone/UPI of co-members: only when caller and target are both approved members of the trip.
create or replace function public.get_member_contacts(p_trip_id uuid)
returns table (user_id uuid, full_name text, phone text, upi_id text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.full_name, p.phone, p.upi_id
  from public.trip_members m
  join public.profiles p on p.id = m.user_id
  where m.trip_id = p_trip_id
    and m.status = 'approved'
    and (select private.is_approved_member(p_trip_id));
$$;
revoke all on function public.get_member_contacts(uuid) from public, anon;
grant execute on function public.get_member_contacts(uuid) to authenticated;
