-- Default app_config, reference places, Realtime publication.

insert into public.app_config (key, value) values
  ('vehicle_capacities', '{"hatchback":{"seats":4,"bags":2},"sedan":{"seats":4,"bags":3},"suv":{"seats":6,"bags":4},"innova":{"seats":7,"bags":5}}'),
  ('buffers', '{"flight_pre_min":120,"train_pre_min":30,"flight_exit_min":30,"train_exit_min":15,"slack_min":15,"max_wait_min":60}'),
  ('delay_change_threshold_min', '10'),
  ('api_budgets', '{"railradar":3,"aerodatabox":6,"aeroapi":20}'),
  ('polling', '{"start_before_min":360,"slow_until_min":120,"slow_every_min":30,"fast_every_min":10,"arrival_grace_min":30}'),
  ('vacation_peak_dates', '[]'),
  ('default_per_km', '{"hatchback":14,"sedan":16,"suv":20,"innova":22}'),
  ('tariff_markup', '[1.0, 1.15]'),
  ('min_bucket_fares', '5'),
  ('origin_radius_m', '2000'),
  ('trip_end_grace_min', '60')
on conflict (key) do nothing;

insert into public.places (label, kind, lat, lng, cluster_key, radius_m) values
  ('VIT Vellore (Main Gate)', 'campus', 12.9692, 79.1559, 'VIT', 1500),
  ('Katpadi Junction', 'station', 12.9714, 79.1376, 'KPD', 800),
  ('Chennai Airport', 'airport', 12.9941, 80.1709, 'MAA', 3000),
  ('Chennai Central', 'station', 13.0827, 80.2757, 'MAS', 1500),
  ('Bengaluru Airport', 'airport', 13.1986, 77.7066, 'BLR', 4000),
  ('KSR Bengaluru City', 'station', 12.9781, 77.5697, 'SBC', 1500);

alter publication supabase_realtime add table
  public.trips, public.trip_members, public.alerts, public.agent_events, public.settlements;
