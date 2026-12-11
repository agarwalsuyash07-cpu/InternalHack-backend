-- Real published rates instead of demo tariffs and made-up paid fares. Looked up 2026-12-11.
-- Long trips: operators' one-way formula, max(km, 130) x rate + Rs 400 driver allowance, plus tolls.
--   https://globaldroptaxi.com/services/one-way-drop-taxi  https://ravidroptaxi.com/chennai-airport-drop-taxi
--   https://go2onewaytaxi.com/call-taxi-in-vellore/
-- Katpadi cabs: https://fasttrackcalltaxi.in/vellore (Rs 100 for 3 km, then Rs 22/km, AC)
-- Katpadi autos: Tamil Nadu fares of 27 Oct 2026, Rs 50 for 1.8 km then Rs 25/km. The night rate is in fares.py.
--   https://www.dtnext.in/news/tamilnadu/tamil-nadu-revises-auto-fares-after-13-years-minimum-charge-fixed-at-rs-50

delete from public.fare_reports where source = 'seed';
delete from public.tariffs
where source_note in ('demo seed value, not a quoted tariff', 'rough estimate, not a quoted tariff');

-- One cheaper and one dearer row per vehicle, so the estimate is a range.
insert into public.tariffs (provider, vehicle, route_key, package_price, included_km, per_km, source_note)
select 'other', r.vehicle, k.route_key, 130 * r.per_km + 400 + h.toll[r.n], 130, r.per_km,
       'one-way drop taxi rate + Rs 400 driver + Rs ' || h.toll[r.n] || ' toll, 2026-12-11'
from (values
  ('hatchback', 1, 14), ('hatchback', 2, 15),  -- priced as a sedan: the published hatchback rate is the same
  ('sedan', 1, 14), ('sedan', 2, 15),
  ('suv', 1, 19), ('suv', 2, 20),
  ('innova', 1, 20), ('innova', 2, 21)
) r (vehicle, n, per_km)
cross join (values
  ('MAA', array[95, 95]), ('MAS', array[95, 95]),
  ('BLR', array[135, 380]), ('SBC', array[135, 380])  -- via Hoskote or via Krishnagiri; toll sites disagree
) h (hub, toll)
cross join lateral (values ('VIT->' || h.hub), (h.hub || '->VIT')) k (route_key);

insert into public.tariffs (provider, vehicle, route_key, package_price, included_km, base_fare, per_km, source_note)
select 'other', r.vehicle, k.route_key, r.package_price, r.included_km, r.base_fare, r.per_km, r.note || ', 2026-12-11'
from (values
  ('auto', null::int, null::int, 5, 25, 'Tamil Nadu auto fare: Rs 50 for 1.8 km, then Rs 25/km'),
  ('hatchback', 100, 3, null, 22, 'Fasttrack Vellore city meter'),
  ('sedan', 100, 3, null, 22, 'Fasttrack Vellore city meter'),
  ('suv', 133, 3, null, 29, 'estimate: no local rate published, cab meter x 4/3 as on long trips'),
  ('innova', 133, 3, null, 29, 'estimate: no local rate published, cab meter x 4/3 as on long trips')
) r (vehicle, package_price, included_km, base_fare, per_km, note)
cross join (values ('VIT->KPD'), ('KPD->VIT')) k (route_key);

-- Reprice trips people can still join.
select private.enqueue_job('fare_reported', jsonb_build_object('route_key', route_key), 'fare_reported:rates-20261211:' || route_key)
from (select distinct route_key from public.trips where status in ('open', 'full')) t;
