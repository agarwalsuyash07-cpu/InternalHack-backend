-- Whole-cab prices students actually see, given by the team on 2026-12-11. The published rates came out too low.
-- Same price both ways, except autos, which ask for more leaving the station.

delete from public.tariffs where source_note like '%, 2026-12-11';  -- rows from 20261211000002
update public.app_config set value = '[1.0, 1.0]' where key = 'tariff_markup';  -- show these prices as given

insert into public.tariffs (provider, vehicle, route_key, package_price, source_note)
select 'other', p.vehicle, k.route_key, p.price,
       case when p.given then 'student price, 2026-12-11' else 'scaled from student prices, 2026-12-11' end
from (values
  ('MAA', 'hatchback', 3139, true), ('MAA', 'sedan', 3284, true), ('MAA', 'suv', 6000, true), ('MAA', 'innova', 6300, false),
  ('MAS', 'hatchback', 3424, true), ('MAS', 'sedan', 3618, true), ('MAS', 'suv', 6707, true), ('MAS', 'innova', 7040, false),
  ('BLR', 'hatchback', 5000, true), ('BLR', 'sedan', 5373, true), ('BLR', 'suv', 8355, true), ('BLR', 'innova', 8770, false),
  ('SBC', 'hatchback', 4992, true), ('SBC', 'sedan', 5375, true), ('SBC', 'suv', 9528, true), ('SBC', 'innova', 10000, false),
  -- No SUV price given: 1.75 x sedan, the average of the other four routes. Innova is 1.05 x SUV, as operators charge.
  ('KPD', 'hatchback', 229, true), ('KPD', 'sedan', 236, true), ('KPD', 'suv', 410, false), ('KPD', 'innova', 430, false),
  ('KPD', 'auto', 200, true)
) p (hub, vehicle, price, given)
cross join lateral (values ('VIT->' || p.hub), (p.hub || '->VIT')) k (route_key);

insert into public.tariffs (provider, vehicle, route_key, package_price, source_note) values
  ('other', 'auto', 'KPD->VIT', 300, 'student price, 2026-12-11');  -- with the 200 above: a 200-300 range

-- Reprice trips people can still join.
select private.enqueue_job('fare_reported', jsonb_build_object('route_key', route_key), 'fare_reported:students-20261211:' || route_key)
from (select distinct route_key from public.trips where status in ('open', 'full')) t;
