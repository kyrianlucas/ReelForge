-- PHASE 3: PAYMENTS
--
-- We write down what a pack costs and gives BEFORE sending anyone to Stripe.
-- When Stripe says "paid", we use our own record, so nothing in the browser
-- can change how many credits a payment is worth.

create type public.payment_status as enum ('pending', 'paid');

create table public.payments (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references auth.users (id) on delete restrict,
  pack_id           text not null,
  amount_cents      integer not null check (amount_cents > 0),
  credits           bigint not null check (credits > 0),
  status            public.payment_status not null default 'pending',
  stripe_session_id text unique,
  payment_intent    text unique,
  created_at        timestamptz not null default now(),
  paid_at           timestamptz,
  check ((status = 'paid') = (payment_intent is not null and paid_at is not null))
);
create index payments_user_idx on public.payments (user_id, created_at desc);

-- One row per Stripe refund or dispute, holding its latest known state.
-- There is no link to "payments" on purpose: Stripe may tell us about a refund
-- before it tells us about the payment.
create table public.payment_reversals (
  stripe_id      text primary key,
  payment_intent text not null,
  amount_cents   integer not null check (amount_cents > 0),
  -- Is this money gone from us right now?
  takes_money    boolean not null,
  -- What this should do to the account, if anything.
  account_action public.account_status not null default 'active',
  is_final       boolean not null,
  event_at       timestamptz not null
);
create index payment_reversals_intent_idx on public.payment_reversals (payment_intent);

-- Why an account was flagged or suspended. For the admin only.
create table public.account_flags (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  status     public.account_status not null,
  reason     text not null,
  created_at timestamptz not null default now()
);
create index account_flags_user_idx on public.account_flags (user_id, id desc);

-- Lets us trace ledger rows back to the payment they belong to.
alter table public.credit_ledger add column payment_id uuid references public.payments (id) on delete restrict;
create index credit_ledger_payment_idx on public.credit_ledger (payment_id) where payment_id is not null;

alter table public.payments enable row level security;
alter table public.payment_reversals enable row level security;
alter table public.account_flags enable row level security;

grant select (id, user_id, status, credits, amount_cents, created_at) on public.payments to authenticated;
grant select on public.payments, public.payment_reversals, public.account_flags to service_role;

create policy "Users can read their own payments"
  on public.payments for select
  to authenticated
  using ((select auth.uid()) = user_id);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- Makes an account stricter, never more lenient. Only an admin lifts a suspension.
create function private.restrict_account(p_user_id uuid, p_status public.account_status, p_reason text)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_status = 'active' then
    return;
  end if;
  insert into public.account_flags (user_id, status, reason) values (p_user_id, p_status, p_reason);
  -- The enum is ordered: active < flagged < suspended.
  update public.profiles set status = p_status where id = p_user_id and status < p_status;
end;
$$;

-- Makes the credits taken back match the money taken back, whatever order the
-- news arrived in. Repeating it changes nothing. Call with the account locked.
create function private.apply_reversals(p_payment public.payments)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_lost_cents bigint;
  v_should_be  bigint;
  v_taken      bigint;
  v_entries    bigint;
  v_change     bigint;
begin
  select coalesce(sum(amount_cents), 0) into v_lost_cents
    from public.payment_reversals
    where payment_intent = p_payment.payment_intent and takes_money;

  -- Part of a cent's worth is rounded up, in our favour. Never more than was sold.
  v_should_be := ceil(
    p_payment.credits::numeric * least(v_lost_cents, p_payment.amount_cents) / p_payment.amount_cents
  );

  select coalesce(-sum(amount), 0), count(*) into v_taken, v_entries
    from public.credit_ledger
    where payment_id = p_payment.id and kind in ('reversal', 'adjustment');

  v_change := v_taken - v_should_be;
  if v_change = 0 then
    return;
  end if;

  -- The balance may go below zero if the credits were already spent.
  -- That is correct: the user owes them, and can't generate until it's settled.
  insert into public.credit_ledger (user_id, kind, amount, idempotency_key, payment_id, note)
  values (
    p_payment.user_id,
    case when v_change < 0 then 'reversal' else 'adjustment' end::public.ledger_kind,
    v_change,
    'reversal:' || p_payment.id || ':' || (v_entries + 1),
    p_payment.id,
    case when v_change < 0 then 'Money returned to the customer' else 'Money came back to us' end
  );

  if (select sum(amount) from public.credit_ledger where user_id = p_payment.user_id) < 0 then
    perform private.restrict_account(p_payment.user_id, 'flagged', 'Balance below zero after a refund or dispute');
  end if;
end;
$$;

-- News about one Stripe payment is handled one message at a time.
create function private.lock_payment_intent(p_payment_intent text)
returns void
language sql
set search_path = ''
as $$
  select pg_advisory_xact_lock(hashtextextended(p_payment_intent, 0));
$$;

-- ---------------------------------------------------------------------------
-- Called by our server only
-- ---------------------------------------------------------------------------

-- Notes a purchase before checkout. Returns its id, or null if suspended.
create function public.create_payment(p_user_id uuid, p_pack_id text, p_amount_cents integer, p_credits bigint)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if private.lock_account(p_user_id) = 'suspended' then
    return null;
  end if;
  insert into public.payments (user_id, pack_id, amount_cents, credits)
  values (p_user_id, p_pack_id, p_amount_cents, p_credits)
  returning id into v_id;
  return v_id;
end;
$$;

-- Stripe confirmed the money: add the credits, once.
-- Returns 'paid' or 'already_paid'.
create function public.record_payment(
  p_payment_id     uuid,
  p_session_id     text,
  p_payment_intent text,
  p_amount_cents   bigint,
  p_currency       text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment public.payments;
  v_action  public.account_status;
begin
  if p_session_id is null or p_payment_intent is null then
    raise exception 'A paid checkout needs a session and a payment intent';
  end if;
  perform private.lock_payment_intent(p_payment_intent);

  select * into v_payment from public.payments where id = p_payment_id;
  if not found then
    raise exception 'Unknown payment %', p_payment_id;
  end if;
  perform private.lock_account(v_payment.user_id);
  -- Read again: another copy of this message may have finished while we waited.
  select * into v_payment from public.payments where id = p_payment_id;

  if v_payment.status = 'paid' then
    if v_payment.payment_intent <> p_payment_intent then
      raise exception 'Payment % was already paid by a different charge', p_payment_id;
    end if;
    return 'already_paid';
  end if;

  if p_currency is distinct from 'cad' or p_amount_cents is distinct from v_payment.amount_cents then
    raise exception 'Payment % should be % cents CAD, but Stripe reports % %',
      p_payment_id, v_payment.amount_cents, p_amount_cents, p_currency;
  end if;

  update public.payments
    set status = 'paid', paid_at = now(), stripe_session_id = p_session_id, payment_intent = p_payment_intent
    where id = p_payment_id
    returning * into v_payment;

  insert into public.credit_ledger (user_id, kind, amount, idempotency_key, payment_id)
  values (v_payment.user_id, 'purchase', v_payment.credits, 'purchase:' || v_payment.id, v_payment.id);

  -- A refund or dispute may have been reported before this message.
  perform private.apply_reversals(v_payment);
  select max(account_action) into v_action
    from public.payment_reversals where payment_intent = p_payment_intent;
  perform private.restrict_account(v_payment.user_id, coalesce(v_action, 'active'), 'Refund or dispute on payment ' || v_payment.id);
  return 'paid';
end;
$$;

-- Stripe reported a refund or dispute, or a change to one.
-- Returns 'recorded', 'out_of_date' (we already know something newer),
-- or 'waiting_for_payment' (kept, and used once the payment is reported).
create function public.record_reversal(
  p_stripe_id      text,
  p_payment_intent text,
  p_amount_cents   integer,
  p_takes_money    boolean,
  p_account_action public.account_status,
  p_is_final       boolean,
  p_event_at       timestamptz
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before  public.payment_reversals;
  v_payment public.payments;
begin
  perform private.lock_payment_intent(p_payment_intent);

  select * into v_before from public.payment_reversals where stripe_id = p_stripe_id;
  if found and (p_event_at, p_is_final) < (v_before.event_at, v_before.is_final) then
    return 'out_of_date';
  end if;

  insert into public.payment_reversals
    (stripe_id, payment_intent, amount_cents, takes_money, account_action, is_final, event_at)
  values
    (p_stripe_id, p_payment_intent, p_amount_cents, p_takes_money, p_account_action, p_is_final, p_event_at)
  on conflict (stripe_id) do update set
    amount_cents = excluded.amount_cents,
    takes_money = excluded.takes_money,
    account_action = excluded.account_action,
    is_final = excluded.is_final,
    event_at = excluded.event_at;

  select * into v_payment from public.payments where payment_intent = p_payment_intent;
  if not found then
    return 'waiting_for_payment';
  end if;

  perform private.lock_account(v_payment.user_id);
  perform private.apply_reversals(v_payment);
  -- Only act on news, so a repeated message can't undo an admin's decision.
  if v_before.account_action is distinct from p_account_action then
    perform private.restrict_account(v_payment.user_id, p_account_action, 'Stripe ' || p_stripe_id);
  end if;
  return 'recorded';
end;
$$;

grant execute on function
  public.create_payment(uuid, text, integer, bigint),
  public.record_payment(uuid, text, text, bigint, text),
  public.record_reversal(text, text, integer, boolean, public.account_status, boolean, timestamptz)
to service_role;
