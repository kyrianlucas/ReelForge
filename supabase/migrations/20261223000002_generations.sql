-- PHASE 4: SAFE GENERATION
--
-- One generation, in order:
--   1. our server checks the prompt
--   2. start_generation    works out the price and reserves the credits
--   3. our server          sends the job to fal
--   4. complete_generation charges, or fail_generation gives the credits back
-- Steps 2 and 4 each happen completely or not at all.

create type public.model_kind as enum ('image', 'video');
create type public.generation_status as enum ('queued', 'running', 'succeeded', 'failed');

-- ---------------------------------------------------------------------------
-- Prices
-- ---------------------------------------------------------------------------
create table public.models (
  id            text primary key,
  name          text not null,
  tagline       text not null,
  kind          public.model_kind not null,
  fal_endpoint  text not null,
  -- What fal charges us: per image, or per second of video.
  cost_usd      numeric(10, 5) not null check (cost_usd > 0),
  -- Video lengths on offer. Empty for images.
  durations     integer[] not null default '{}',
  aspect_ratios text[] not null check (cardinality(aspect_ratios) > 0),
  is_enabled    boolean not null default true,
  position      integer not null default 0,
  check ((kind = 'video') = (cardinality(durations) > 0))
);

-- Exactly one row. The admin page will edit it later.
create table public.app_settings (
  id                  boolean primary key default true check (id),
  -- Our price = fal's price x markup. 1 or less would mean selling at a loss.
  markup              numeric(6, 3) not null default 2 check (markup > 1),
  -- fal bills in US dollars and we sell in Canadian. Kept above the real rate
  -- on purpose, so a currency swing can't eat the profit.
  usd_to_cad          numeric(6, 4) not null default 1.50 check (usd_to_cad >= 1),
  stuck_after_minutes integer not null default 15 check (stuck_after_minutes between 5 and 240)
);
insert into public.app_settings default values;

insert into public.models (id, name, tagline, kind, fal_endpoint, cost_usd, durations, aspect_ratios, position) values
  ('flux-schnell', 'FLUX schnell', 'Fast, low-cost images', 'image',
    'fal-ai/flux/schnell', 0.003, '{}', '{16:9,1:1,9:16}', 1),
  ('flux-2-pro', 'FLUX.2 pro', 'Detailed images', 'image',
    'fal-ai/flux-2-pro', 0.03, '{}', '{16:9,1:1,9:16}', 2),
  ('seedance-fast', 'Seedance 1.0 fast', 'Low-cost video', 'video',
    'fal-ai/bytedance/seedance/v1/pro/fast/text-to-video', 0.024, '{5,10}', '{16:9,1:1,9:16}', 3),
  ('kling-turbo', 'Kling 2.5 turbo', 'Smooth, lifelike motion', 'video',
    'fal-ai/kling-video/v2.5-turbo/pro/text-to-video', 0.07, '{5,10}', '{16:9,1:1,9:16}', 4);

create function private.cost_usd(p_model public.models, p_seconds integer)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select p_model.cost_usd * case p_model.kind when 'video' then p_seconds else 1 end;
$$;

-- 1 credit = CA$0.01. Always rounded up, so a price never falls below its markup.
create function private.price_credits(p_cost_usd numeric)
returns bigint
language sql
stable
set search_path = ''
as $$
  select ceil(p_cost_usd * markup * usd_to_cad * 100)::bigint from public.app_settings;
$$;

-- ---------------------------------------------------------------------------
-- Generations
-- ---------------------------------------------------------------------------
create table public.generations (
  -- Also the reservation id in the credit ledger.
  id              uuid primary key,
  user_id         uuid not null references auth.users (id) on delete restrict,
  model_id        text not null references public.models (id),
  prompt          text not null check (char_length(prompt) between 1 and 2000),
  seconds         integer,
  aspect_ratio    text not null,
  status          public.generation_status not null default 'queued',
  -- Prices as they were at the time. Changing the markup never rewrites history.
  credits         bigint not null check (credits > 0),
  cost_usd        numeric(10, 5) not null check (cost_usd > 0),
  -- Known only to our server and fal, so nobody else can report a result.
  webhook_token   uuid not null default gen_random_uuid(),
  fal_request_id  text unique,
  result_url      text,
  failure         text check (failure in ('rejected', 'failed', 'timed_out')),
  failure_detail  text,
  -- Set when fal finished after we had already returned the credits.
  late_success_at timestamptz,
  created_at      timestamptz not null default now(),
  finished_at     timestamptz,
  check ((status = 'succeeded') = (result_url is not null)),
  check ((status = 'failed') = (failure is not null)),
  check ((status in ('succeeded', 'failed')) = (finished_at is not null))
);
create index generations_user_idx on public.generations (user_id, created_at desc);
create index generations_open_idx on public.generations (created_at) where status in ('queued', 'running');

alter table public.models enable row level security;
alter table public.app_settings enable row level security;
alter table public.generations enable row level security;

grant select on public.models, public.app_settings, public.generations to service_role;
-- Not granted: our costs, fal's ids and the webhook token.
grant select (id, user_id, model_id, prompt, seconds, aspect_ratio, status, credits, result_url, failure, created_at, finished_at)
  on public.generations to authenticated;

create policy "Users can read their own generations"
  on public.generations for select
  to authenticated
  using ((select auth.uid()) = user_id);

-- What the studio shows: one row per model and length, with our price.
create function public.get_prices()
returns table (
  model_id text, name text, tagline text, kind public.model_kind,
  aspect_ratios text[], seconds integer, credits bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  select m.id, m.name, m.tagline, m.kind, m.aspect_ratios, d.seconds,
         private.price_credits(private.cost_usd(m, d.seconds))
  from public.models m
  left join lateral unnest(m.durations) as d (seconds) on true
  where m.is_enabled
  order by m.position, d.seconds;
$$;

-- ---------------------------------------------------------------------------
-- Moving a generation forward. Called by our server only.
-- ---------------------------------------------------------------------------

-- Prices the job, reserves the credits and saves the job, all together.
-- Returns 'started', 'already_started', 'price_changed', 'unavailable',
-- 'insufficient_credits' or 'account_suspended'.
create function public.start_generation(
  p_user_id          uuid,
  p_id               uuid,
  p_model_id         text,
  p_prompt           text,
  p_seconds          integer,
  p_aspect_ratio     text,
  p_expected_credits bigint
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_model   public.models;
  v_owner   uuid;
  v_cost    numeric;
  v_credits bigint;
  v_answer  text;
begin
  perform private.lock_account(p_user_id);

  -- The same click sent twice.
  select user_id into v_owner from public.generations where id = p_id;
  if found then
    if v_owner <> p_user_id then
      raise exception 'Generation % belongs to someone else', p_id;
    end if;
    return 'already_started';
  end if;

  select * into v_model from public.models where id = p_model_id and is_enabled;
  if not found
    or not (p_aspect_ratio = any (v_model.aspect_ratios)) or p_aspect_ratio is null
    or (v_model.kind = 'image' and p_seconds is not null)
    or (v_model.kind = 'video' and (p_seconds is null or not (p_seconds = any (v_model.durations))))
  then
    return 'unavailable';
  end if;

  v_cost := private.cost_usd(v_model, p_seconds);
  v_credits := private.price_credits(v_cost);
  -- Never charge a price the user didn't see.
  if p_expected_credits is distinct from v_credits then
    return 'price_changed';
  end if;

  v_answer := public.reserve_credits(p_user_id, p_id, v_credits);
  if v_answer <> 'reserved' then
    return v_answer;
  end if;

  insert into public.generations (id, user_id, model_id, prompt, seconds, aspect_ratio, credits, cost_usd)
  values (p_id, p_user_id, p_model_id, p_prompt, p_seconds, p_aspect_ratio, v_credits, v_cost);
  return 'started';
end;
$$;

-- Locks the owner's account, then reads the job, so two reports take turns.
create function private.lock_generation(p_id uuid)
returns public.generations
language plpgsql
set search_path = ''
as $$
declare
  v_job public.generations;
begin
  select * into v_job from public.generations where id = p_id;
  if not found then
    raise exception 'Unknown generation %', p_id;
  end if;
  perform private.lock_account(v_job.user_id);
  select * into v_job from public.generations where id = p_id;
  return v_job;
end;
$$;

-- fal accepted the job. The result may already have arrived, so only a
-- queued job becomes running.
create function public.mark_generation_sent(p_id uuid, p_request_id text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.generations := private.lock_generation(p_id);
begin
  if v_job.fal_request_id is not null and v_job.fal_request_id <> p_request_id then
    raise exception 'Generation % already has another fal request', p_id;
  end if;
  update public.generations
    set fal_request_id = p_request_id,
        status = case when status = 'queued' then 'running' else status end
    where id = p_id;
end;
$$;

-- Success: save the result and charge.
-- Returns 'succeeded', 'already_succeeded' or 'too_late'.
create function public.complete_generation(p_id uuid, p_result_url text)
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
    set status = 'succeeded', result_url = p_result_url, finished_at = now()
    where id = p_id;
  return 'succeeded';
end;
$$;

-- Failure or timeout: give the credits back.
-- Returns 'failed', 'already_failed' or 'already_succeeded'.
create function public.fail_generation(p_id uuid, p_failure text, p_detail text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job    public.generations := private.lock_generation(p_id);
  v_answer text;
begin
  if v_job.status in ('succeeded', 'failed') then
    return 'already_' || v_job.status;
  end if;

  v_answer := public.release_reservation(p_id, 'Generation ' || p_failure);
  if v_answer <> 'released' then
    raise exception 'Generation % could not be released: %', p_id, v_answer;
  end if;
  update public.generations
    set status = 'failed', failure = p_failure, failure_detail = left(p_detail, 1000), finished_at = now()
    where id = p_id;
  return 'failed';
end;
$$;

-- ---------------------------------------------------------------------------
-- Stuck jobs
-- ---------------------------------------------------------------------------

-- First net: jobs our server should ask fal about.
create function public.get_stuck_generations()
returns table (id uuid, fal_request_id text, fal_endpoint text, kind public.model_kind)
language sql
stable
security definer
set search_path = ''
as $$
  select g.id, g.fal_request_id, m.fal_endpoint, m.kind
  from public.generations g
  join public.models m on m.id = g.model_id
  cross join public.app_settings s
  where g.status in ('queued', 'running')
    and g.created_at < now() - make_interval(mins => s.stuck_after_minutes)
  order by g.created_at
  limit 10;
$$;

-- Second net: runs inside the database, so credits come back even if our
-- server or fal is down. Waits four times longer than the first net.
create function private.release_abandoned_generations()
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_id    uuid;
  v_count integer := 0;
begin
  for v_id in
    select g.id from public.generations g cross join public.app_settings s
    where g.status in ('queued', 'running')
      and g.created_at < now() - make_interval(mins => s.stuck_after_minutes * 4)
    order by g.user_id, g.id
  loop
    if public.fail_generation(v_id, 'timed_out', 'Released by the database safety net') = 'failed' then
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- Wakes our server when there are stuck jobs. The address and password are kept
-- in Supabase Vault as "app_url" and "cron_secret". Without them it does nothing.
create function private.request_stuck_job_check()
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_url    text;
  v_secret text;
begin
  if not exists (select from public.get_stuck_generations()) then
    return;
  end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'app_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cron_secret';
  if v_url is null or v_secret is null then
    return;
  end if;
  perform net.http_post(
    url := v_url || '/api/jobs/stuck',
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_secret),
    timeout_milliseconds := 60000
  );
end;
$$;

select cron.schedule('check-stuck-jobs', '* * * * *', 'select private.request_stuck_job_check()');
select cron.schedule('release-abandoned-jobs', '*/5 * * * *', 'select private.release_abandoned_generations()');

grant execute on function public.get_prices() to authenticated;
grant execute on function
  public.start_generation(uuid, uuid, text, text, integer, text, bigint),
  public.mark_generation_sent(uuid, text),
  public.complete_generation(uuid, text),
  public.fail_generation(uuid, text, text),
  public.get_stuck_generations()
to service_role;
