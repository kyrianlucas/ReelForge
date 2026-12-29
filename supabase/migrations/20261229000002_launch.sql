-- PHASE 9: LAUNCH

-- ---------------------------------------------------------------------------
-- 1. Which version of the terms each user accepted at sign-up
-- ---------------------------------------------------------------------------
-- Users may read it but, like status, have no permission to change it.
alter table public.profiles add column terms_version text check (char_length(terms_version) <= 20);

create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, terms_version) values (new.id, left(new.raw_user_meta_data ->> 'terms_version', 20));
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Two-step login for admins
-- ---------------------------------------------------------------------------
-- 'no' for everyone who isn't an admin, 'needs_code' until the code from the
-- authenticator app was given in this session, less than 12 hours ago, then 'yes'.
-- Supabase signs these facts, so a browser can't make them up.
create function public.admin_access()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when not public.is_admin() then 'no'
    when auth.jwt() ->> 'aal' = 'aal2' and exists (
      select from jsonb_array_elements(auth.jwt() -> 'amr') as step
      where step ->> 'method' = 'totp'
        and to_timestamp((step ->> 'timestamp')::bigint) > now() - interval '12 hours'
    ) then 'yes'
    else 'needs_code'
  end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Deleting an account when its owner asks for it
-- ---------------------------------------------------------------------------
-- Wipes the prompts, name and uploads, and returns the files to delete. Payments,
-- credits and takes stay as numbers, because the books must still add up. Our server
-- then deletes the files and lets Supabase scramble the email address.
-- Returns {"answer": "deleted" | "is_admin" | "still_running", "paths": [...]}. Safe to repeat.
create function public.admin_delete_account(p_admin_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_paths jsonb;
begin
  perform private.require_admin(p_admin_id);
  perform private.lock_account(p_user_id);
  if exists (select from private.admins where user_id = p_user_id) then
    return jsonb_build_object('answer', 'is_admin', 'paths', '[]'::jsonb);
  end if;
  if exists (select from public.generations where user_id = p_user_id and status in ('queued', 'running')) then
    return jsonb_build_object('answer', 'still_running', 'paths', '[]'::jsonb);
  end if;

  select coalesce(jsonb_agg(o.name), '[]') into v_paths
  from storage.objects o
  where o.bucket_id = 'takes' and split_part(o.name, '/', 1) = p_user_id::text;

  update public.generations
    set prompt = '[deleted]', failure_detail = null, deleted_at = coalesce(deleted_at, now())
    where user_id = p_user_id;
  delete from public.uploads where user_id = p_user_id;
  update public.profiles set display_name = null where id = p_user_id;

  if not exists (
    select from public.admin_actions where action = 'delete_account' and user_id = p_user_id
  ) then
    perform private.log_action(p_admin_id, 'delete_account', p_user_id, 'Deleted an account at its owner''s request');
  end if;
  return jsonb_build_object('answer', 'deleted', 'paths', v_paths);
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Is the background work still alive? The uptime check asks every few minutes.
-- ---------------------------------------------------------------------------
-- Everything here should be done within minutes. If not, the timer, our server or
-- the email service has stopped, and nobody would notice.
create function public.find_problems()
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select array_remove(array[
    case when exists (
      select from public.generations
      where status in ('queued', 'running') and created_at < now() - interval '30 minutes'
    ) then 'unfinished takes' end,
    case when exists (
      select from public.owner_alerts where sent_at is null and created_at < now() - interval '30 minutes'
    ) then 'unsent alerts' end,
    case when exists (
      select from public.generations g
      join storage.objects o on o.bucket_id = 'takes' and o.name = g.file_path
      where g.expires_at < now() - interval '1 day'
    ) then 'old files' end
  ], null);
$$;

grant execute on function public.admin_access() to authenticated;
grant execute on function public.find_problems(), public.admin_delete_account(uuid, uuid) to service_role;
