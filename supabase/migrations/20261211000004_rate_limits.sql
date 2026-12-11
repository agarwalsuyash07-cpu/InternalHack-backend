-- Per-user hourly limits on the actions that queue jobs and alert other people, and the API budgets now in use.

update public.app_config set value = (value - 'aerodatabox' - 'aeroapi') || '{"tomtom": 600}' where key = 'api_budgets';
insert into public.app_config (key, value) values ('rate_limits', '{"create_trip":10,"join_trip":20,"push_token":20}')
on conflict (key) do nothing;

create table private.rate_limits (
  user_id uuid not null references auth.users (id) on delete cascade,
  action text not null,
  window_start timestamptz not null default now(),
  hits int not null default 1,
  primary key (user_id, action)
);
alter table private.rate_limits enable row level security;

-- A refused call rolls its own count back, so only calls that went through use up the limit.
create function private.trg_rate_limit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_hits int;
begin
  -- The worker has no uid, and a host approving someone is not that rider's own action.
  if v_uid is null or v_uid::text is distinct from coalesce(to_jsonb(new)->>'user_id', to_jsonb(new)->>'host_id') then
    return new;
  end if;
  insert into private.rate_limits as r (user_id, action) values (v_uid, tg_argv[0])
  on conflict (user_id, action) do update set
    hits = case when r.window_start <= now() - interval '1 hour' then 1 else r.hits + 1 end,
    window_start = case when r.window_start <= now() - interval '1 hour' then now() else r.window_start end
  returning hits into v_hits;
  if v_hits > (private.cfg('rate_limits') ->> tg_argv[0])::int then
    perform private.fail('RATE_LIMITED', 'You have done this many times in the last hour. Please try again later.');
  end if;
  return new;
end $$;
revoke all on function private.trg_rate_limit() from public, anon, authenticated;

create trigger trips_rate_limit before insert on public.trips
  for each row execute function private.trg_rate_limit('create_trip');
create trigger trip_members_rate_limit before insert or update of status on public.trip_members
  for each row when (new.role = 'member' and new.status in ('pending', 'approved'))
  execute function private.trg_rate_limit('join_trip');
create trigger push_tokens_rate_limit before insert on public.push_tokens
  for each row execute function private.trg_rate_limit('push_token');
