-- Aviationstack is the live flight provider. Free plan: 100 calls/month -> 3/day.
update public.app_config set value = value || '{"aviationstack": 3}'::jsonb where key = 'api_budgets';
