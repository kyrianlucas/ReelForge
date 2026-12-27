-- PHASE 8: CREATIVE TOOLS
-- Pictures as a starting point, two models side by side, and deleting takes.

-- ---------------------------------------------------------------------------
-- Uploaded pictures
-- ---------------------------------------------------------------------------
create table public.uploads (
  id         uuid primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  -- Set once the picture has been checked and saved. Until then it can't be used.
  path       text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '1 day'
);
create index uploads_user_idx on public.uploads (user_id, created_at desc);
alter table public.uploads enable row level security;
grant select (id, user_id, path, expires_at) on public.uploads to authenticated;
grant select on public.uploads to service_role;
create policy "Users can read their own uploads"
  on public.uploads for select
  to authenticated
  using ((select auth.uid()) = user_id);

alter table public.app_settings
  add column max_uploads_per_minute integer not null default 6 check (max_uploads_per_minute > 0),
  add column max_uploads_per_day integer not null default 50 check (max_uploads_per_day > 0);

-- Called BEFORE the picture is read or checked, so a flood is stopped cheaply.
-- Returns 'ok', 'account_suspended', 'too_fast' or 'daily_limit'.
create function public.start_upload(p_user_id uuid, p_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings public.app_settings;
begin
  if private.lock_account(p_user_id) = 'suspended' then
    return 'account_suspended';
  end if;
  select * into v_settings from public.app_settings;
  if (select count(*) from public.uploads where user_id = p_user_id and created_at > now() - interval '1 minute')
    >= v_settings.max_uploads_per_minute
  then
    return 'too_fast';
  end if;
  if (select count(*) from public.uploads where user_id = p_user_id and created_at > now() - interval '1 day')
    >= v_settings.max_uploads_per_day
  then
    return 'daily_limit';
  end if;
  insert into public.uploads (id, user_id) values (p_id, p_user_id);
  return 'ok';
end;
$$;

create function public.finish_upload(p_id uuid, p_path text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.uploads set path = p_path where id = p_id;
$$;

-- The rows only matter while a picture can be used or counts towards a limit.
select cron.schedule('forget-old-uploads', '27 4 * * *',
  $$delete from public.uploads where created_at < now() - interval '3 days'$$);

-- ---------------------------------------------------------------------------
-- Models that can start from a picture. fal charges the same per second.
-- ---------------------------------------------------------------------------
alter table public.models add column image_endpoint text check (image_endpoint is null or kind = 'video');
update public.models set image_endpoint = 'fal-ai/bytedance/seedance/v1/pro/fast/image-to-video' where id = 'seedance-fast';
update public.models set image_endpoint = 'fal-ai/kling-video/v2.5-turbo/pro/image-to-video' where id = 'kling-turbo';

drop function public.get_prices();
create function public.get_prices()
returns table (
  model_id text, name text, tagline text, kind public.model_kind,
  aspect_ratios text[], seconds integer, credits bigint, takes_picture boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select m.id, m.name, m.tagline, m.kind, m.aspect_ratios, d.seconds,
         private.price_credits(private.cost_usd(m, d.seconds)), m.image_endpoint is not null
  from public.models m
  left join lateral unnest(m.durations) as d (seconds) on true
  where m.is_enabled
  order by m.position, d.seconds;
$$;

-- ---------------------------------------------------------------------------
-- Generations
-- ---------------------------------------------------------------------------
alter table public.generations
  -- The exact address the job went to, so a later change to a model can't lose a running job.
  add column fal_endpoint text,
  add column upload_id uuid references public.uploads (id) on delete set null,
  -- Shared by the two takes of a comparison.
  add column comparison_id uuid,
  -- Deleted by the user. The row stays: it explains the credits and counts towards the limits.
  add column deleted_at timestamptz,
  add constraint generations_deleted_check check (deleted_at is null or status in ('succeeded', 'failed'));
update public.generations g set fal_endpoint = m.fal_endpoint from public.models m where m.id = g.model_id;
alter table public.generations alter column fal_endpoint set not null;

grant select (comparison_id) on public.generations to authenticated;
alter policy "Users can read their own generations" on public.generations
  using ((select auth.uid()) = user_id and deleted_at is null);

-- start_generation, now with an optional picture. Everything about money is unchanged.
-- New answer: 'picture_gone'.
drop function public.start_generation(uuid, uuid, text, text, integer, text, bigint);
create function public.start_generation(
  p_user_id          uuid,
  p_id               uuid,
  p_model_id         text,
  p_prompt           text,
  p_seconds          integer,
  p_aspect_ratio     text,
  p_expected_credits bigint,
  p_upload_id        uuid default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status   public.account_status;
  v_model    public.models;
  v_owner    uuid;
  v_endpoint text;
  v_cost     numeric;
  v_credits  bigint;
  v_balance  bigint;
  v_is_free  boolean;
  v_limit    text;
  v_spent    numeric;
  v_cap      numeric;
begin
  v_status := private.lock_account(p_user_id);

  -- The same click sent twice.
  select user_id into v_owner from public.generations where id = p_id;
  if found then
    if v_owner <> p_user_id then
      raise exception 'Generation % belongs to someone else', p_id;
    end if;
    return 'already_started';
  end if;

  if v_status = 'suspended' then
    return 'account_suspended';
  end if;
  v_limit := private.user_limit(p_user_id);
  if v_limit is not null then
    return v_limit;
  end if;

  select * into v_model from public.models where id = p_model_id and is_enabled;
  if not found then
    return 'unavailable';
  end if;
  v_endpoint := case when p_upload_id is null then v_model.fal_endpoint else v_model.image_endpoint end;
  if v_endpoint is null
    or p_aspect_ratio is null
    -- A video made from a picture always has the picture's own shape.
    or (p_upload_id is null and not (p_aspect_ratio = any (v_model.aspect_ratios)))
    or (p_upload_id is not null and p_aspect_ratio <> 'auto')
    or (v_model.kind = 'image' and p_seconds is not null)
    or (v_model.kind = 'video' and (p_seconds is null or not (p_seconds = any (v_model.durations))))
  then
    return 'unavailable';
  end if;
  if p_upload_id is not null and not exists (
    select from public.uploads
    where id = p_upload_id and user_id = p_user_id and path is not null and expires_at > now()
  ) then
    return 'picture_gone';
  end if;

  v_cost := private.cost_usd(v_model, p_seconds);
  v_credits := private.price_credits(v_cost);
  -- Never charge a price the user didn't see.
  if p_expected_credits is distinct from v_credits then
    return 'price_changed';
  end if;

  -- Checked before the cap, so someone who can't pay can't trigger the pause.
  select coalesce(sum(amount), 0) into v_balance from public.credit_ledger where user_id = p_user_id;
  v_is_free := v_balance < v_credits and coalesce(private.free_model_for(p_user_id) = p_model_id, false);
  if v_balance < v_credits and not v_is_free then
    return 'insufficient_credits';
  end if;

  -- From here until we finish, nobody else can add to today's total.
  perform private.lock_spending();
  if private.is_generation_paused() then
    return 'paused';
  end if;
  v_spent := private.spent_today();
  select daily_cap_usd into v_cap from public.app_settings;
  if v_spent + v_cost > v_cap then
    perform private.pause_until_tomorrow(v_spent);
    return 'paused';
  end if;

  -- A free take is a normal one, paid with credits we give for it.
  if v_is_free then
    perform public.add_credits(p_user_id, 'bonus', v_credits, 'free-take:' || p_user_id, 'Free first take');
  end if;
  if public.reserve_credits(p_user_id, p_id, v_credits) <> 'reserved' then
    raise exception 'Generation % could not reserve its credits', p_id;
  end if;

  insert into public.generations
    (id, user_id, model_id, prompt, seconds, aspect_ratio, credits, cost_usd, fal_endpoint, upload_id)
  values
    (p_id, p_user_id, p_model_id, p_prompt, p_seconds, p_aspect_ratio, v_credits, v_cost, v_endpoint, p_upload_id);
  return 'started';
end;
$$;

-- The same shot with two models. Both are reserved, or neither is.
-- Each one is a normal take from then on: charged if it works, returned if it fails.
create function public.start_comparison(
  p_user_id          uuid,
  p_ids              uuid[],
  p_model_ids        text[],
  p_prompt           text,
  p_seconds          integer,
  p_aspect_ratio     text,
  p_expected_credits bigint[],
  p_upload_id        uuid default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_first  text;
  v_answer text;
begin
  if cardinality(p_ids) <> 2 or cardinality(p_model_ids) <> 2 or cardinality(p_expected_credits) <> 2
    or p_ids[1] = p_ids[2] or p_model_ids[1] = p_model_ids[2]
    or (select count(distinct kind) from public.models where id = any (p_model_ids)) <> 1
  then
    return 'unavailable';
  end if;
  -- Held until the end, also when the part below is undone.
  perform private.lock_account(p_user_id);

  begin
    for i in 1..2 loop
      v_answer := public.start_generation(p_user_id, p_ids[i], p_model_ids[i], p_prompt, p_seconds,
        p_aspect_ratio, p_expected_credits[i], p_upload_id);
      if i = 1 then
        v_first := v_answer;
      end if;
      -- Anything but two equal, good answers undoes the whole block.
      if v_answer not in ('started', 'already_started') or v_answer <> v_first then
        raise exception using errcode = 'RF001';
      end if;
    end loop;
    if v_answer = 'started' then
      update public.generations set comparison_id = p_ids[1] where id = any (p_ids);
    end if;
    return v_answer;
  exception when sqlstate 'RF001' then
    null;
  end;

  -- Undoing also undid the pause and the owner's alert, so set those again.
  if v_answer = 'paused' then
    perform private.lock_spending();
    if not private.is_generation_paused() then
      perform private.pause_until_tomorrow(private.spent_today());
    end if;
  end if;
  return case when v_answer in ('started', 'already_started') then 'unavailable' else v_answer end;
end;
$$;

-- Takes a finished take out of the gallery. Returns its files, so the server can
-- remove them at once. If that fails, the clean-up below finds them.
create function public.delete_take(p_user_id uuid, p_id uuid)
returns table (path text)
language sql
security definer
set search_path = ''
as $$
  with gone as (
    update public.generations set deleted_at = now()
    where id = p_id and user_id = p_user_id and status in ('succeeded', 'failed') and deleted_at is null
    returning file_path, preview_path
  )
  select f from gone, unnest(array[file_path, preview_path]) as f where f is not null;
$$;

create or replace function public.get_stuck_generations()
returns table (id uuid, fal_request_id text, fal_endpoint text, kind public.model_kind)
language sql
stable
security definer
set search_path = ''
as $$
  select g.id, g.fal_request_id, g.fal_endpoint, m.kind
  from public.generations g
  join public.models m on m.id = g.model_id
  cross join public.app_settings s
  where g.status in ('queued', 'running')
    and g.created_at < now() - make_interval(mins => s.stuck_after_minutes)
  order by g.created_at
  limit 10;
$$;

-- Also: takes the user deleted, and uploaded pictures. A picture is kept two hours
-- longer than it can be chosen, so a job that just started can still fetch it.
create or replace function public.get_files_to_delete()
returns table (path text)
language sql
stable
security definer
set search_path = ''
as $$
  select o.name
  from storage.objects o
  left join public.generations g on g.id::text = split_part(o.name, '/', 2)
  left join public.uploads u on u.id::text = split_part(o.name, '/', 2)
  where o.bucket_id = 'takes'
    and case
      when g.id is not null then g.status = 'failed' or g.deleted_at is not null or coalesce(g.expires_at <= now(), false)
      when u.id is not null then u.expires_at <= now() - interval '2 hours'
      else true
    end
  order by o.created_at
  limit 500;
$$;

grant execute on function public.get_prices() to authenticated;
grant execute on function
  public.start_upload(uuid, uuid),
  public.finish_upload(uuid, text),
  public.start_generation(uuid, uuid, text, text, integer, text, bigint, uuid),
  public.start_comparison(uuid, uuid[], text[], text, integer, text, bigint[], uuid),
  public.delete_take(uuid, uuid)
to service_role;
