-- PHASE 7: ADMIN DASHBOARD
-- Every function here checks for itself that the caller is an admin. So even if
-- a page of ours forgets to check, the database still says no.

-- In the private schema, which neither browsers nor our server can reach.
-- An admin is added by hand, in the SQL editor. No code can do it.
create table private.admins (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

-- Everything an admin changed. Rows can't be edited or removed.
create table public.admin_actions (
  id         bigint generated always as identity primary key,
  admin_id   uuid not null,
  action     text not null,
  user_id    uuid,
  details    text not null,
  created_at timestamptz not null default now()
);
alter table public.admin_actions enable row level security;

create function private.refuse_history_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'The admin history can only be added to.' using errcode = 'restrict_violation';
end;
$$;
create trigger admin_actions_no_change
  before update or delete on public.admin_actions
  for each row execute function private.refuse_history_change();
create trigger admin_actions_no_truncate
  before truncate on public.admin_actions
  for each statement execute function private.refuse_history_change();

create function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select from private.admins where user_id = (select auth.uid()));
$$;

create function private.require_admin(p_admin_id uuid)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if not exists (select from private.admins where user_id = p_admin_id) then
    raise exception 'Only an admin can do this' using errcode = 'insufficient_privilege';
  end if;
end;
$$;

create function private.log_action(p_admin_id uuid, p_action text, p_user_id uuid, p_details text)
returns void
language sql
set search_path = ''
as $$
  insert into public.admin_actions (admin_id, action, user_id, details)
  values (p_admin_id, p_action, p_user_id, p_details);
$$;

-- ---------------------------------------------------------------------------
-- Stripe's real fees
-- ---------------------------------------------------------------------------
alter table public.payments
  add column stripe_fee_cents integer,
  add column fee_checked_at timestamptz,
  -- A refund or dispute can change the fee, so then it is looked up again.
  add column fee_stale_at timestamptz not null default now();

create function private.fee_may_have_changed()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  update public.payments set fee_stale_at = clock_timestamp() where payment_intent = new.payment_intent;
  return null;
end;
$$;
create trigger payment_reversals_change_fee
  after insert or update on public.payment_reversals
  for each row execute function private.fee_may_have_changed();

create function public.get_payments_without_fee()
returns table (id uuid, payment_intent text, asked_at timestamptz)
language sql
security definer
set search_path = ''
as $$
  select p.id, p.payment_intent, clock_timestamp()
  from public.payments p
  where p.status = 'paid' and (p.fee_checked_at is null or p.fee_checked_at < p.fee_stale_at)
  order by p.paid_at
  limit 20;
$$;

-- p_asked_at is when we started asking. If something changed since, it stays on the list.
create function public.set_payment_fee(p_id uuid, p_fee_cents integer, p_asked_at timestamptz)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.payments set stripe_fee_cents = p_fee_cents, fee_checked_at = p_asked_at
  where id = p_id and (fee_checked_at is null or fee_checked_at < p_asked_at);
$$;

-- ---------------------------------------------------------------------------
-- Reports
-- ---------------------------------------------------------------------------

-- Money in and out since a moment, in Canadian cents.
create function private.money_since(p_from timestamptz)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with paid as (
    select
      coalesce(sum(amount_cents), 0) as revenue,
      -- Until Stripe tells us the real fee: 2.9% + 30 cents.
      coalesce(sum(coalesce(stripe_fee_cents, ceil(amount_cents * 0.029) + 30)), 0) as fees,
      count(*) filter (where stripe_fee_cents is null) as estimated
    from public.payments where status = 'paid' and paid_at >= p_from
  ),
  returned as (
    select coalesce(sum(r.amount_cents), 0) as returned
    from public.payment_reversals r
    join public.payments p on p.payment_intent = r.payment_intent
    where r.takes_money and r.event_at >= p_from
  ),
  made as (
    select
      count(*) as takes,
      count(*) filter (where status = 'failed') as failed,
      -- The same rule as the daily cap: everything fal may bill us for.
      ceil(coalesce(sum(cost_usd) filter (where failure is distinct from 'rejected'), 0)
        * (select usd_to_cad from public.app_settings) * 100) as fal
    from public.generations where created_at >= p_from
  )
  select jsonb_build_object(
    'revenue', revenue, 'returned', returned, 'fees', fees, 'feesEstimated', estimated, 'fal', fal,
    'profit', revenue - returned - fees - fal, 'takes', takes, 'failed', failed
  ) from paid, returned, made;
$$;

create function public.admin_overview(p_admin_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin(p_admin_id);
  return (
    select jsonb_build_object(
      'markup', s.markup,
      'capUsd', s.daily_cap_usd,
      'spentUsd', private.spent_today(),
      'isPaused', s.is_paused,
      'pausedUntil', case when s.paused_until > now() then s.paused_until end,
      'today', private.money_since(private.start_of_day()),
      'month', private.money_since(date_trunc('month', now(), s.business_timezone)),
      -- Credits people hold but haven't used. We still owe them takes for these.
      'creditsOwed', (
        select coalesce(sum(b.balance), 0)
        from (select sum(amount) as balance from public.credit_ledger group by user_id) b where b.balance > 0
      ),
      'spenders', (
        select coalesce(jsonb_agg(t order by t.paid desc), '[]') from (
          select p.user_id as id, u.email, pr.status, sum(p.amount_cents) as paid,
            (select count(*) from public.generations g where g.user_id = p.user_id) as takes
          from public.payments p
          join auth.users u on u.id = p.user_id
          join public.profiles pr on pr.id = p.user_id
          where p.status = 'paid'
          group by p.user_id, u.email, pr.status
          order by paid desc limit 10
        ) t
      ),
      -- Flagged accounts first: those still wait for a decision.
      'flagged', (
        select coalesce(jsonb_agg(t order by t.status, t.at desc), '[]') from (
          select pr.id, u.email, pr.status, f.reason, f.created_at as at
          from public.profiles pr
          join auth.users u on u.id = pr.id
          left join lateral (
            select reason, created_at from public.account_flags where user_id = pr.id order by id desc limit 1
          ) f on true
          where pr.status <> 'active'
          order by pr.status, f.created_at desc limit 50
        ) t
      ),
      'blocked', (
        select coalesce(jsonb_agg(t order by t.at desc), '[]') from (
          select b.id, b.user_id as "userId", u.email, b.stage, b.category, b.prompt, b.created_at as at
          from public.blocked_attempts b join auth.users u on u.id = b.user_id
          order by b.created_at desc limit 20
        ) t
      ),
      'failed', (
        select coalesce(jsonb_agg(t order by t.at desc), '[]') from (
          select g.id, g.user_id as "userId", u.email, m.name as model, g.failure, g.failure_detail as detail,
            g.late_success_at is not null as "finishedLate", g.created_at as at
          from public.generations g
          join auth.users u on u.id = g.user_id
          join public.models m on m.id = g.model_id
          where g.status = 'failed'
          order by g.created_at desc limit 20
        ) t
      ),
      'actions', (
        select coalesce(jsonb_agg(t order by t.id desc), '[]') from (
          select a.id, a.details, a.user_id as "userId", u.email, a.created_at as at
          from public.admin_actions a left join auth.users u on u.id = a.user_id
          order by a.id desc limit 20
        ) t
      )
    )
    from public.app_settings s
  );
end;
$$;

-- Everything about one user, or null.
create function public.admin_user(p_admin_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin(p_admin_id);
  return (
    select jsonb_build_object(
      'id', pr.id, 'email', u.email, 'status', pr.status, 'joined', pr.created_at,
      'isAdmin', exists (select from private.admins a where a.user_id = pr.id),
      'balance', (select coalesce(sum(amount), 0) from public.credit_ledger where user_id = pr.id),
      'paid', (select coalesce(sum(amount_cents), 0) from public.payments where user_id = pr.id and status = 'paid'),
      'returned', (
        select coalesce(sum(r.amount_cents), 0) from public.payment_reversals r
        join public.payments p on p.payment_intent = r.payment_intent
        where p.user_id = pr.id and r.takes_money
      ),
      'flags', (
        select coalesce(jsonb_agg(t order by t.id desc), '[]') from (
          select id, status, reason, created_at as at from public.account_flags
          where user_id = pr.id order by id desc limit 20
        ) t
      ),
      'takes', (
        select coalesce(jsonb_agg(t order by t.at desc), '[]') from (
          select g.id, m.name as model, g.prompt, g.status, g.failure, g.credits, g.created_at as at,
            private.has_entry('refund', g.id) as "isRefunded"
          from public.generations g join public.models m on m.id = g.model_id
          where g.user_id = pr.id order by g.created_at desc limit 50
        ) t
      )
    )
    from public.profiles pr join auth.users u on u.id = pr.id
    where pr.id = p_user_id
  );
end;
$$;

create function public.admin_find_user(p_admin_id uuid, p_email text)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin(p_admin_id);
  return (select id from auth.users where email = lower(trim(p_email)) limit 1);
end;
$$;

-- ---------------------------------------------------------------------------
-- Buttons. Each change and its history row are saved together, or not at all.
-- ---------------------------------------------------------------------------
create function public.admin_set_paused(p_admin_id uuid, p_paused boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_admin(p_admin_id);
  perform public.set_generation_paused(p_paused);
  perform private.log_action(p_admin_id, 'kill_switch', null,
    case when p_paused then 'Paused all generation' else 'Resumed generation' end);
end;
$$;

-- The limits here catch typing mistakes, such as 200 instead of 2.00.
-- Below 1.25, Stripe's fee on a small pack could turn a sale into a loss.
create function public.admin_set_limits(p_admin_id uuid, p_markup numeric, p_cap_usd numeric)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before public.app_settings;
begin
  perform private.require_admin(p_admin_id);
  if p_markup is null or p_markup not between 1.25 and 10 or p_cap_usd is null or p_cap_usd not between 0 and 500 then
    return 'out_of_range';
  end if;
  perform private.lock_spending();
  select * into v_before from public.app_settings;
  if (p_markup, p_cap_usd) = (v_before.markup, v_before.daily_cap_usd) then
    return 'unchanged';
  end if;
  update public.app_settings
    set markup = p_markup,
        daily_cap_usd = p_cap_usd,
        -- A higher cap ends a pause that the old cap caused. Never the kill switch.
        paused_until = case when p_cap_usd > greatest(v_before.daily_cap_usd, private.spent_today())
          then null else paused_until end
    where true;
  perform private.log_action(p_admin_id, 'limits', null, format(
    'Markup %s to %s, daily cap US$%s to US$%s',
    trim_scale(v_before.markup), trim_scale(p_markup), trim_scale(v_before.daily_cap_usd), trim_scale(p_cap_usd)));
  return 'saved';
end;
$$;

-- Returns 'saved', 'unchanged' or 'is_admin'.
create function public.admin_set_account(p_admin_id uuid, p_user_id uuid, p_suspend boolean, p_reason text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before public.account_status;
  v_after  public.account_status := case when p_suspend then 'suspended' else 'active' end;
begin
  perform private.require_admin(p_admin_id);
  if coalesce(trim(p_reason), '') = '' then
    raise exception 'A reason is needed';
  end if;
  v_before := private.lock_account(p_user_id);
  if exists (select from private.admins where user_id = p_user_id) then
    return 'is_admin'; -- so you can't lock yourself out
  end if;
  if v_before = v_after then
    return 'unchanged';
  end if;
  update public.profiles set status = v_after where id = p_user_id;
  insert into public.account_flags (user_id, status, reason) values (p_user_id, v_after, 'Admin: ' || p_reason);
  perform private.log_action(p_admin_id, 'account', p_user_id,
    case when p_suspend then 'Suspended: ' else 'Reactivated: ' end || p_reason);
  return 'saved';
end;
$$;

-- Gives back the credits of one finished take, once, and never more than it cost.
-- Returns 'refunded', 'already_refunded' or 'not_charged'.
create function public.admin_refund_take(p_admin_id uuid, p_generation_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_take   public.generations;
  v_answer text;
begin
  perform private.require_admin(p_admin_id);
  select * into v_take from public.generations where id = p_generation_id;
  if not found then
    return 'not_charged';
  end if;
  v_answer := public.refund_charge(p_generation_id, 'Refunded by an admin');
  if v_answer = 'refunded' then
    perform private.log_action(p_admin_id, 'refund', v_take.user_id,
      format('Refunded %s credits for take %s', v_take.credits, left(p_generation_id::text, 8)));
  end if;
  return v_answer;
end;
$$;

-- ---------------------------------------------------------------------------
-- The timer now also asks for missing Stripe fees, every ten minutes.
-- ---------------------------------------------------------------------------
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
    and not (
      extract(minute from now())::integer % 10 = 0
      and (exists (select from public.get_files_to_delete()) or exists (select from public.get_payments_without_fee()))
    )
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

grant execute on function public.is_admin() to authenticated;
grant execute on function
  public.get_payments_without_fee(),
  public.set_payment_fee(uuid, integer, timestamptz),
  public.admin_overview(uuid),
  public.admin_user(uuid, uuid),
  public.admin_find_user(uuid, text),
  public.admin_set_paused(uuid, boolean),
  public.admin_set_limits(uuid, numeric, numeric),
  public.admin_set_account(uuid, uuid, boolean, text),
  public.admin_refund_take(uuid, uuid)
to service_role;
