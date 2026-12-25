-- PHASE 6: STORAGE
-- Finished files live in our own private storage, for a limited time.

-- Private: a file can only be opened through a short-lived link made by our
-- server. There are no storage policies on purpose, so browsers can't list,
-- open, upload or delete anything by themselves.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'takes', 'takes', false, 50 * 1024 * 1024,
  array['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm']
);

alter table public.app_settings
  add column keep_files_days integer not null default 30 check (keep_files_days > 0);

-- fal's own address is no longer kept: it would work for anyone who has it.
alter table public.generations
  drop column result_url,
  add column file_path text,
  add column preview_path text,
  add column expires_at timestamptz,
  add constraint generations_file_check
    check (status <> 'succeeded' or (file_path is not null and preview_path is not null and expires_at is not null));

grant select (file_path, preview_path, expires_at) on public.generations to authenticated;

-- Success: charge the credits. The files must ALREADY be in our storage, so
-- nobody pays for a take we can't show them.
-- Returns 'succeeded', 'already_succeeded' or 'too_late'.
drop function public.complete_generation(uuid, text);
create function public.complete_generation(p_id uuid, p_file_path text, p_preview_path text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job    public.generations := private.lock_generation(p_id);
  v_answer text;
begin
  if v_job.status = 'succeeded' then
    return 'already_succeeded';
  end if;
  -- The credits were already returned. Never charge twice for one promise.
  if v_job.status = 'failed' then
    update public.generations set late_success_at = coalesce(late_success_at, now()) where id = p_id;
    return 'too_late';
  end if;

  v_answer := public.charge_reservation(p_id);
  if v_answer <> 'charged' then
    raise exception 'Generation % could not be charged: %', p_id, v_answer;
  end if;
  update public.generations
    set status = 'succeeded',
        file_path = p_file_path,
        preview_path = p_preview_path,
        -- Fixed now, so changing the setting later never shortens a promise.
        expires_at = now() + make_interval(days => (select keep_files_days from public.app_settings)),
        finished_at = now()
    where id = p_id;
  return 'succeeded';
end;
$$;

-- Files nobody can use any more: expired takes, and leftovers of failed ones.
-- Reads the real list of files, so a file can't be forgotten. If a delete
-- fails, the file is simply on the list again next time.
create function public.get_files_to_delete()
returns table (path text)
language sql
stable
security definer
set search_path = ''
as $$
  select o.name
  from storage.objects o
  left join public.generations g on g.id::text = split_part(o.name, '/', 2)
  where o.bucket_id = 'takes'
    and (g.id is null or g.status = 'failed' or g.expires_at <= now())
  order by o.created_at
  limit 500;
$$;

-- Wakes our server when there is something to do. Old files can wait, so they
-- are only looked for every ten minutes.
create or replace function private.request_background_work()
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_url    text;
  v_secret text;
begin
  if not exists (select from public.get_stuck_generations())
    and not exists (select from public.owner_alerts where sent_at is null)
    and not (extract(minute from now())::integer % 10 = 0 and exists (select from public.get_files_to_delete()))
  then
    return;
  end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'app_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cron_secret';
  if v_url is null or v_secret is null then
    return;
  end if;
  perform net.http_post(
    url := v_url || '/api/jobs/run',
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_secret),
    timeout_milliseconds := 60000
  );
end;
$$;

grant execute on function
  public.complete_generation(uuid, text, text),
  public.get_files_to_delete()
to service_role;
