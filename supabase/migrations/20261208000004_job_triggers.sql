-- DB events -> jobs. idempotency_key = "<type>:<entity id>:<version/timestamp>"; duplicates are ignored.

create or replace function private.trg_trip_created() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.enqueue_job('trip_created', jsonb_build_object('trip_id', new.id), 'trip_created:' || new.id);
  return new;
end $$;

create trigger trips_enqueue_created after insert on public.trips
  for each row execute function private.trg_trip_created();

create or replace function private.trg_member_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.role = 'member' then
    perform private.enqueue_job('join_requested',
      jsonb_build_object('trip_id', new.trip_id, 'member_id', new.id, 'status', new.status),
      'join_requested:' || new.id || ':' || floor(extract(epoch from new.created_at) * 1000)::bigint);
  end if;
  return new;
end $$;

create trigger trip_members_enqueue_insert after insert on public.trip_members
  for each row execute function private.trg_member_insert();

-- Only membership-shaping changes; travel/delay updates by the worker don't re-trigger.
create or replace function private.trg_member_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.enqueue_job('member_changed',
    jsonb_build_object('trip_id', new.trip_id, 'member_id', new.id, 'old_status', old.status, 'new_status', new.status),
    'member_changed:' || new.id || ':' || new.status || ':' || floor(extract(epoch from new.updated_at) * 1000)::bigint);
  return new;
end $$;

create trigger trip_members_enqueue_changed after update on public.trip_members
  for each row
  when (old.status is distinct from new.status or old.seats is distinct from new.seats
        or old.bags is distinct from new.bags or old.window_start is distinct from new.window_start
        or old.window_end is distinct from new.window_end)
  execute function private.trg_member_changed();

create or replace function private.trg_fare_reported() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.enqueue_job('fare_reported',
    jsonb_build_object('fare_report_id', new.id, 'route_key', new.route_key, 'trip_id', new.trip_id),
    'fare_reported:' || new.id);
  return new;
end $$;

create trigger fare_reports_enqueue after insert on public.fare_reports
  for each row execute function private.trg_fare_reported();

revoke all on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_approved_member(uuid), private.is_any_member(uuid), private.is_trip_host(uuid)
  to authenticated;
