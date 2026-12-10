-- Settings switches. They only silence the phone; the alert is still written for the Alerts tab.
-- push_delays covers delays, changed times and money (notifier.py DELAY_TYPES); push_trips covers everything else.
alter table public.profiles
  add column push_trips boolean not null default true,
  add column push_delays boolean not null default true;
grant update (push_trips, push_delays) on public.profiles to authenticated;
