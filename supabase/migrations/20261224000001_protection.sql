-- PHASE 5: PROTECTION
-- Every limit is checked here, in the database, in the same step that reserves
-- the credits. Our server can't forget one, and a rush of requests can't slip past.

alter type public.payment_status add value 'abandoned';

alter table public.app_settings
  -- The kill switch. Only a person turns it on or off.
  add column is_paused boolean not null default false,
  -- Set by the daily cap, and clears itself when the next day starts.
  add column paused_until timestamptz,
  add column daily_cap_usd numeric(10, 2) not null default 50 check (daily_cap_usd >= 0),
  add column business_timezone text not null default 'America/Toronto',
  add column max_per_minute integer not null default 3 check (max_per_minute > 0),
  add column max_per_day integer not null default 50 check (max_per_day > 0),
  add column new_account_days integer not null default 7 check (new_account_days >= 0),
  add column new_account_max_cents integer not null default 500 check (new_account_max_cents > 0),
  add column strikes_to_flag integer not null default 3 check (strikes_to_flag > 0),
  -- The one model a new user may try for free. Null turns the free take off.
  add column free_model_id text references public.models (id) default 'flux-schnell';

create index generations_created_idx on public.generations (created_at);

alter table public.generations drop constraint generations_failure_check;
alter table public.generations add constraint generations_failure_check
  check (failure in ('rejected', 'failed', 'timed_out', 'blocked'));

-- ---------------------------------------------------------------------------
-- Messages to the owner. Saved first and emailed after, so none gets lost.
-- ---------------------------------------------------------------------------
create table public.owner_alerts (
  id         bigint generated always as identity primary key,
  -- One name per event, so the same alert is never sent twice.
  key        text not null unique,
  subject    text not null,
  body       text not null,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  sent_at    timestamptz
);
create index owner_alerts_unsent_idx on public.owner_alerts (id) where sent_at is null;

-- Prompts, uploads and results that were stopped.
create table public.blocked_attempts (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  stage      text not null check (stage in ('prompt', 'upload', 'result')),
  category   text not null,
  -- 'rules' is our own word list, 'ai' is the moderation service.
  source     text not null check (source in ('rules', 'ai')),
  prompt     text,
  created_at timestamptz not null default now()
);
create index blocked_attempts_user_idx on public.blocked_attempts (user_id, created_at desc);

alter table public.owner_alerts enable row level security;
alter table public.blocked_attempts enable row level security;
grant select on public.owner_alerts, public.blocked_attempts to service_role;

create function private.alert_owner(p_key text, p_subject text, p_body text)
returns void
language sql
set search_path = ''
as $$
  insert into public.owner_alerts (key, subject, body) values (p_key, p_subject, p_body)
  on conflict (key) do nothing;
$$;

-- Hands out unsent alerts. One that was handed out but never confirmed is
-- handed out again after five minutes.
create function public.claim_alerts()
returns table (id bigint, subject text, body text)
language sql
security definer
set search_path = ''
as $$
  update public.owner_alerts a set claimed_at = now()
  where a.id in (
    select o.id from public.owner_alerts o
    where o.sent_at is null and (o.claimed_at is null or o.claimed_at < now() - interval '5 minutes')
    order by o.id limit 20
    for update skip locked
  )
  returning a.id, a.subject, a.body;
$$;

create function public.mark_alert_sent(p_id bigint)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.owner_alerts set sent_at = now() where id = p_id;
$$;

-- ---------------------------------------------------------------------------
-- The daily cap and the kill switch
-- ---------------------------------------------------------------------------

-- One lock for the whole site. While a job is being accepted, nobody else can
-- read or change the day's total. Always taken AFTER an account lock.
create function private.lock_spending()
returns void
language sql
set search_path = ''
as $$
  select pg_advisory_xact_lock(hashtextextended('reelforge:spending', 0));
$$;

create function private.start_of_day()
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select date_trunc('day', now(), business_timezone) from public.app_settings;
$$;

-- What fal may bill us for today. Running jobs count from the moment they are
-- accepted. Failed ones count too, because fal can bill those. Only jobs fal
-- refused outright are left out.
create function private.spent_today()
returns numeric
language sql
stable
set search_path = ''
as $$
  select coalesce(sum(cost_usd), 0) from public.generations
  where created_at >= private.start_of_day() and failure is distinct from 'rejected';
$$;

create function private.is_generation_paused()
returns boolean
language sql
stable
set search_path = ''
as $$
  select is_paused or coalesce(paused_until > now(), false) from public.app_settings;
$$;

create function private.pause_until_tomorrow(p_spent numeric)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_settings public.app_settings;
  v_tomorrow timestamptz;
begin
  select * into v_settings from public.app_settings;
  v_tomorrow := (private.start_of_day() at time zone v_settings.business_timezone + interval '1 day')
    at time zone v_settings.business_timezone;
  update public.app_settings set paused_until = v_tomorrow where true;
  perform private.alert_owner(
    'daily_cap:' || (now() at time zone v_settings.business_timezone)::date,
    'ReelForge paused: daily spending cap reached',
    format(
      E'Generation is paused for everyone.\n\nPossible fal costs today: US$%s\nDaily cap: US$%s\n\nIt starts again by itself at %s (%s). Jobs that are already running will finish.\n\nIf this is more than you expected, check for abuse before raising the cap.',
      round(p_spent, 2), v_settings.daily_cap_usd,
      to_char(v_tomorrow at time zone v_settings.business_timezone, 'YYYY-MM-DD HH24:MI'), v_settings.business_timezone
    )
  );
end;
$$;

-- The kill switch. Once this returns true, no new job can be accepted.
-- Turning it off also ends a pause caused by the cap.
create function public.set_generation_paused(p_paused boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.lock_spending();
  update public.app_settings
    set is_paused = p_paused,
        paused_until = case when p_paused then paused_until end
    where true;
end;
$$;

-- ---------------------------------------------------------------------------
-- Limits per user
-- ---------------------------------------------------------------------------

-- Returns null when the user may generate, or the reason they may not.
create function private.user_limit(p_user_id uuid)
returns text
language sql
stable
set search_path = ''
as $$
  select case
    when (
      (select count(*) from public.generations g
        where g.user_id = p_user_id and g.created_at > now() - interval '1 minute')
      + (select count(*) from public.blocked_attempts b
        where b.user_id = p_user_id and b.created_at > now() - interval '1 minute')
    ) >= s.max_per_minute then 'too_fast'
    when (
      select count(*) from public.generations g
      where g.user_id = p_user_id and g.created_at > now() - interval '1 day'
    ) >= s.max_per_day then 'daily_limit'
  end
  from public.app_settings s;
$$;

-- A quick look before the content check, so a blocked user can't keep it busy.
-- start_generation checks everything again, with locks.
create function public.check_generation_allowed(p_user_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p.status = 'suspended' then 'account_suspended'
    when private.is_generation_paused() then 'paused'
    else coalesce(private.user_limit(p.id), 'ok')
  end
  from public.profiles p where p.id = p_user_id;
$$;

-- The model this user can still try for free, or null. Once per account, and
-- only after the email address is confirmed.
create function private.free_model_for(p_user_id uuid)
returns text
language sql
stable
set search_path = ''
as $$
  select s.free_model_id
  from public.app_settings s
  join public.models m on m.id = s.free_model_id and m.is_enabled
  join auth.users u on u.id = p_user_id and u.email_confirmed_at is not null
  where not exists (
      select from public.credit_ledger where idempotency_key = 'bonus:free-take:' || p_user_id
    )
    -- Someone who owes credits doesn't get a free one.
    and (select coalesce(sum(amount), 0) from public.credit_ledger where user_id = p_user_id) >= 0;
$$;

-- What the studio needs to know about the signed-in user.
create function public.get_my_status()
returns table (is_paused boolean, free_model_id text, limited_until timestamptz, max_pack_cents integer)
language sql
stable
security definer
set search_path = ''
as $$
  select
    private.is_generation_paused(),
    private.free_model_for(p.id),
    case when p.created_at + make_interval(days => s.new_account_days) > now()
      then p.created_at + make_interval(days => s.new_account_days) end,
    s.new_account_max_cents
  from public.profiles p cross join public.app_settings s
  where p.id = (select auth.uid());
$$;

-- ---------------------------------------------------------------------------
-- start_generation, now with every limit
-- ---------------------------------------------------------------------------
-- New answers: 'paused', 'too_fast' and 'daily_limit'.
create or replace function public.start_generation(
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
  v_status  public.account_status;
  v_model   public.models;
  v_owner   uuid;
  v_cost    numeric;
  v_credits bigint;
  v_balance bigint;
  v_is_free boolean;
  v_limit   text;
  v_spent   numeric;
  v_cap     numeric;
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

  insert into public.generations (id, user_id, model_id, prompt, seconds, aspect_ratio, credits, cost_usd)
  values (p_id, p_user_id, p_model_id, p_prompt, p_seconds, p_aspect_ratio, v_credits, v_cost);
  return 'started';
end;
$$;

-- ---------------------------------------------------------------------------
-- Blocked content
-- ---------------------------------------------------------------------------

-- Logs a blocked attempt. Repeat offenders are flagged for the owner to review.
create function public.record_blocked_attempt(
  p_user_id uuid, p_stage text, p_category text, p_source text, p_prompt text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status  public.account_status := private.lock_account(p_user_id);
  v_strikes integer;
  v_id      bigint;
begin
  insert into public.blocked_attempts (user_id, stage, category, source, prompt)
  values (p_user_id, p_stage, p_category, p_source, left(p_prompt, 2000))
  returning id into v_id;

  -- Anything sexual about minors needs a person to look at it right away. The AI
  -- check understands meaning, so it can suspend. Our word list can't tell
  -- "no nudity" from the real thing, so a match there only flags the account.
  if p_category = 'minors' then
    perform private.restrict_account(
      p_user_id,
      case p_source when 'ai' then 'suspended' else 'flagged' end::public.account_status,
      'Blocked attempt ' || v_id || ': minors'
    );
    perform private.alert_owner(
      'blocked:' || v_id,
      'ReelForge: please review an account today',
      format(
        E'A %s was blocked for sexual content about minors. The account is now %s.\n\nAccount: %s\nBlocked attempt: %s',
        p_stage, case p_source when 'ai' then 'suspended' else 'flagged' end, p_user_id, v_id
      )
    );
    return;
  end if;

  select count(*) into v_strikes from public.blocked_attempts
    where user_id = p_user_id and created_at > now() - interval '30 days';
  if v_status = 'active' and v_strikes >= (select strikes_to_flag from public.app_settings) then
    perform private.restrict_account(p_user_id, 'flagged', v_strikes || ' blocked attempts in 30 days');
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Purchases by new accounts
-- ---------------------------------------------------------------------------
-- Stolen cards are usually used on brand-new accounts, so a new one can buy a
-- single small pack at first. Answers: 'ok', 'account_suspended', 'new_account_limit'.
drop function public.create_payment(uuid, text, integer, bigint);
create function public.create_payment(p_user_id uuid, p_pack_id text, p_amount_cents integer, p_credits bigint)
returns table (answer text, payment_id uuid, payment_created_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment public.payments;
  v_is_new  boolean;
  v_max     integer;
begin
  if private.lock_account(p_user_id) = 'suspended' then
    return query select 'account_suspended', null::uuid, null::timestamptz;
    return;
  end if;

  select p.created_at + make_interval(days => s.new_account_days) > now(), s.new_account_max_cents
    into v_is_new, v_max
    from public.profiles p cross join public.app_settings s where p.id = p_user_id;

  if v_is_new then
    if p_amount_cents > v_max
      or exists (select from public.payments where user_id = p_user_id and status = 'paid')
    then
      return query select 'new_account_limit', null::uuid, null::timestamptz;
      return;
    end if;
    -- Reuse a checkout that is still open. Two open ones could both be paid.
    -- A checkout closes 23 hours after it was created.
    select * into v_payment from public.payments
      where user_id = p_user_id and status = 'pending' and created_at > now() - interval '23 hours'
      order by created_at desc limit 1;
    if found then
      return query select 'ok', v_payment.id, v_payment.created_at;
      return;
    end if;
  end if;

  insert into public.payments (user_id, pack_id, amount_cents, credits)
  values (p_user_id, p_pack_id, p_amount_cents, p_credits)
  returning * into v_payment;
  return query select 'ok', v_payment.id, v_payment.created_at;
end;
$$;

-- Checkout failed to open, so the user never saw a page to pay on.
create function public.abandon_payment(p_payment_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.payments set status = 'abandoned' where id = p_payment_id and status = 'pending';
end;
$$;

-- ---------------------------------------------------------------------------
-- Timers
-- ---------------------------------------------------------------------------
-- Wakes our server when there are stuck jobs OR unsent alerts.
create function private.request_background_work()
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

select cron.unschedule('check-stuck-jobs');
drop function private.request_stuck_job_check();
select cron.schedule('background-work', '* * * * *', 'select private.request_background_work()');
-- Blocked prompts can be personal, so they aren't kept forever.
select cron.schedule('forget-old-blocked-attempts', '17 4 * * *',
  $$delete from public.blocked_attempts where created_at < now() - interval '180 days'$$);

grant execute on function public.get_my_status() to authenticated;
grant execute on function
  public.claim_alerts(),
  public.mark_alert_sent(bigint),
  public.set_generation_paused(boolean),
  public.check_generation_allowed(uuid),
  public.record_blocked_attempt(uuid, text, text, text, text),
  public.create_payment(uuid, text, integer, bigint),
  public.abandon_payment(uuid)
to service_role;
