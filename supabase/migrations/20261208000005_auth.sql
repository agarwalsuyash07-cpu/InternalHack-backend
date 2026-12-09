-- VIT-only sign-up: before-user-created hook (clean error) + profile trigger (backstop).

create or replace function public.hook_vit_only_signup(event jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
begin
  if lower(coalesce(event -> 'user' ->> 'email', '')) ~ '^[^@\s]+@vitstudent\.ac\.in$' then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object('error', jsonb_build_object(
    'http_code', 403, 'message', 'Only VIT student accounts can sign in.'));
end $$;

grant usage on schema public to supabase_auth_admin;
grant execute on function public.hook_vit_only_signup(jsonb) to supabase_auth_admin;
revoke execute on function public.hook_vit_only_signup(jsonb) from authenticated, anon, public;

-- Prefill from Google metadata; rejects non-VIT emails even if the hook is misconfigured.
create or replace function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if lower(coalesce(new.email, '')) !~ '^[^@\s]+@vitstudent\.ac\.in$' then
    raise exception 'Only VIT student accounts can sign in.' using errcode = 'P0001';
  end if;
  insert into public.profiles (id, email, full_name, avatar_url)
  values (new.id, lower(new.email),
          coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', ''),
          coalesce(new.raw_user_meta_data ->> 'avatar_url', new.raw_user_meta_data ->> 'picture'))
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.handle_new_user();

revoke all on function private.handle_new_user() from public, anon, authenticated;
