-- Host removes a rider; a device stops receiving pushes on sign-out.

create or replace function public.remove_member(p_member_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_uid();
  v_m public.trip_members;
  v_trip public.trips;
begin
  select * into v_m from public.trip_members where id = p_member_id;
  if not found then perform private.fail('MEMBER_NOT_FOUND', 'Member not found.'); end if;
  -- Lock trip before member, the same order as leave_trip, so the two can't deadlock.
  select * into v_trip from public.trips where id = v_m.trip_id for update;
  if v_trip.host_id <> v_uid then perform private.fail('NOT_HOST', 'Only the host can remove riders.'); end if;
  if v_m.user_id = v_uid then perform private.fail('CANNOT_REMOVE_HOST', 'Leave or cancel the trip instead.'); end if;
  select * into v_m from public.trip_members where id = p_member_id for update;
  if v_m.status not in ('approved', 'needs_regroup') then
    perform private.fail('NOT_REMOVABLE', 'Only riders on the trip can be removed; decline pending requests instead.');
  end if;
  if v_trip.status not in ('open', 'full', 'confirmed') then
    perform private.fail('TRIP_LOCKED', 'Riders can no longer be removed from this trip.');
  end if;

  update public.trip_members set status = 'removed' where id = v_m.id;  -- member_changed job: agent re-plans, tells the rest
  perform private.refresh_fill(v_trip.id);
  perform private.notify(array[v_m.user_id], v_trip.id, 'declined', jsonb_build_object('variant', 'removed'),
    v_m.id || ':removed:' || private.now_key());
end $$;

create or replace function public.unregister_push_token(p_token text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.push_tokens where expo_token = p_token and user_id = private.require_uid();
end $$;

revoke all on function public.remove_member(uuid), public.unregister_push_token(text) from public, anon;
grant execute on function public.remove_member(uuid), public.unregister_push_token(text) to authenticated;
