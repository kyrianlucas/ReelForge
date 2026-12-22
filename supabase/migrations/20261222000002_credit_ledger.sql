-- PHASE 2: THE CREDIT BANK
--
-- There is no "balance" column anywhere. A balance is always the sum of a
-- user's ledger rows, so every credit can be traced to the reason it exists.
--
-- How one generation moves 10 credits:
--   start      reserve  -10
--   success    release  +10  and  charge -10   (written together)
--   failure    release  +10
--   later      refund   +10                    (only after a charge)

create type public.ledger_kind as enum (
  'purchase',    -- bought with money
  'bonus',       -- given for free
  'reserve',     -- set aside while a generation runs
  'release',     -- the set-aside credits come back
  'charge',      -- spent on a finished generation
  'refund',      -- a charge was given back
  'reversal',    -- a purchase was undone (refund or chargeback)
  'adjustment'   -- a correction by an admin
);

create table public.credit_ledger (
  id              bigint generated always as identity primary key,
  -- "restrict": an account with money history can't be erased by accident.
  user_id         uuid not null references auth.users (id) on delete restrict,
  kind            public.ledger_kind not null,
  amount          bigint not null,
  reservation_id  uuid,
  -- Every event has one name, like "purchase:cs_123" or "charge:<reservation>".
  -- "unique" makes the database itself refuse to record the same event twice.
  idempotency_key text not null unique,
  note            text,
  created_at      timestamptz not null default now(),

  constraint amount_has_the_right_sign check (
    case
      when kind in ('purchase', 'bonus', 'release', 'refund') then amount > 0
      when kind in ('reserve', 'charge', 'reversal') then amount < 0
      else amount <> 0
    end
  ),
  -- Stops a typo from creating a fortune.
  constraint amount_is_sane check (abs(amount) <= 1000000),
  constraint reservation_when_needed check (
    (kind in ('reserve', 'release', 'charge', 'refund')) = (reservation_id is not null)
  )
);

create index credit_ledger_user_idx on public.credit_ledger (user_id, id desc) include (kind, amount);

-- ---------------------------------------------------------------------------
-- Append-only: rows can be added, never changed or removed. By anyone.
-- ---------------------------------------------------------------------------
create function private.refuse_ledger_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'The credit ledger is append-only. Add a correcting row instead.'
    using errcode = 'restrict_violation';
end;
$$;

create trigger credit_ledger_no_change
  before update or delete on public.credit_ledger
  for each row execute function private.refuse_ledger_change();

create trigger credit_ledger_no_truncate
  before truncate on public.credit_ledger
  for each statement execute function private.refuse_ledger_change();

-- ---------------------------------------------------------------------------
-- Who may read it
-- ---------------------------------------------------------------------------
alter table public.credit_ledger enable row level security;

-- Users can't see idempotency_key or note: those may hold payment ids or
-- private admin remarks. Nobody, not even the server, may insert directly.
grant select (id, user_id, kind, amount, reservation_id, created_at)
  on public.credit_ledger to authenticated;
grant select on public.credit_ledger to service_role;

create policy "Users can read their own ledger"
  on public.credit_ledger for select
  to authenticated
  using ((select auth.uid()) = user_id);

create function public.get_my_credits()
returns table (balance bigint, held bigint)
language sql
stable
set search_path = ''
as $$
  select
    coalesce(sum(amount), 0)::bigint,
    coalesce(-sum(amount) filter (where kind in ('reserve', 'release')), 0)::bigint
  from public.credit_ledger
  where user_id = (select auth.uid());
$$;

-- ---------------------------------------------------------------------------
-- The lock that prevents double spending
-- ---------------------------------------------------------------------------
-- Every function below calls this first. It locks the user's profile row, so
-- a second request for the SAME user waits until the first one has finished.
-- Different users never wait for each other.
create function private.lock_account(p_user_id uuid)
returns public.account_status
language plpgsql
set search_path = ''
as $$
declare
  v_status public.account_status;
begin
  -- In stricter modes, a request that waited here would still see the old
  -- balance afterwards. Refuse rather than risk it.
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Credit functions need the "read committed" isolation level.';
  end if;

  select status into v_status from public.profiles where id = p_user_id for update;
  if not found then
    raise exception 'Unknown user %', p_user_id;
  end if;
  return v_status;
end;
$$;

-- ---------------------------------------------------------------------------
-- The only ways to move credits. Expected outcomes are returned as text;
-- anything that means "our code has a bug" raises an error.
-- ---------------------------------------------------------------------------

-- Adds bought or free credits. Safe to repeat with the same key.
-- Returns 'added' or 'already_added'.
create function public.add_credits(
  p_user_id uuid,
  p_kind    public.ledger_kind,
  p_amount  bigint,
  p_key     text,
  p_note    text default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.credit_ledger;
begin
  if p_kind is null or p_kind not in ('purchase', 'bonus') then
    raise exception 'add_credits only accepts purchase or bonus, not %', p_kind;
  end if;
  if coalesce(p_key, '') = '' then
    raise exception 'add_credits needs a key';
  end if;

  perform private.lock_account(p_user_id);

  select * into v_existing from public.credit_ledger
    where idempotency_key = p_kind || ':' || p_key;
  if found then
    if v_existing.user_id <> p_user_id or v_existing.amount <> p_amount then
      raise exception 'Key % was already used for a different payment', p_key;
    end if;
    return 'already_added';
  end if;

  insert into public.credit_ledger (user_id, kind, amount, idempotency_key, note)
  values (p_user_id, p_kind, p_amount, p_kind || ':' || p_key, p_note);
  return 'added';
end;
$$;

-- Sets credits aside before a generation starts.
-- Returns 'reserved', 'already_reserved', 'insufficient_credits' or 'account_suspended'.
create function public.reserve_credits(p_user_id uuid, p_reservation_id uuid, p_amount bigint)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status   public.account_status;
  v_existing public.credit_ledger;
  v_balance  bigint;
begin
  if p_amount is null or p_amount <= 0 then
    raise exception 'A reservation must be more than zero';
  end if;

  v_status := private.lock_account(p_user_id);

  select * into v_existing from public.credit_ledger
    where idempotency_key = 'reserve:' || p_reservation_id;
  if found then
    if v_existing.user_id <> p_user_id or v_existing.amount <> -p_amount then
      raise exception 'Reservation % already exists with different details', p_reservation_id;
    end if;
    return 'already_reserved';
  end if;

  if v_status = 'suspended' then
    return 'account_suspended';
  end if;

  -- We hold the lock, so nothing can change this number before we insert.
  select coalesce(sum(amount), 0) into v_balance from public.credit_ledger where user_id = p_user_id;
  if v_balance < p_amount then
    return 'insufficient_credits';
  end if;

  insert into public.credit_ledger (user_id, kind, amount, reservation_id, idempotency_key)
  values (p_user_id, 'reserve', -p_amount, p_reservation_id, 'reserve:' || p_reservation_id);
  return 'reserved';
end;
$$;

-- Shared by the three functions below: finds a reservation and locks its owner.
create function private.lock_reservation(p_reservation_id uuid)
returns public.credit_ledger
language plpgsql
set search_path = ''
as $$
declare
  v_reserve public.credit_ledger;
begin
  select * into v_reserve from public.credit_ledger
    where idempotency_key = 'reserve:' || p_reservation_id;
  if not found then
    raise exception 'Unknown reservation %', p_reservation_id;
  end if;
  perform private.lock_account(v_reserve.user_id);
  return v_reserve;
end;
$$;

create function private.has_entry(p_kind public.ledger_kind, p_reservation_id uuid)
returns boolean
language sql
set search_path = ''
as $$
  select exists (
    select from public.credit_ledger where idempotency_key = p_kind || ':' || p_reservation_id
  );
$$;

-- The generation worked: turn the reservation into a charge.
-- Returns 'charged', 'already_charged' or 'already_released'.
create function public.charge_reservation(p_reservation_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reserve public.credit_ledger := private.lock_reservation(p_reservation_id);
begin
  if private.has_entry('charge', p_reservation_id) then
    return 'already_charged';
  end if;
  -- The user already got these credits back, so a late success is on us.
  if private.has_entry('release', p_reservation_id) then
    return 'already_released';
  end if;

  insert into public.credit_ledger (user_id, kind, amount, reservation_id, idempotency_key)
  values
    (v_reserve.user_id, 'release', -v_reserve.amount, p_reservation_id, 'release:' || p_reservation_id),
    (v_reserve.user_id, 'charge', v_reserve.amount, p_reservation_id, 'charge:' || p_reservation_id);
  return 'charged';
end;
$$;

-- The generation failed or timed out: give the reserved credits back.
-- Returns 'released', 'already_released' or 'already_charged'.
create function public.release_reservation(p_reservation_id uuid, p_note text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reserve public.credit_ledger := private.lock_reservation(p_reservation_id);
begin
  if private.has_entry('charge', p_reservation_id) then
    return 'already_charged';
  end if;
  if private.has_entry('release', p_reservation_id) then
    return 'already_released';
  end if;

  insert into public.credit_ledger (user_id, kind, amount, reservation_id, idempotency_key, note)
  values (v_reserve.user_id, 'release', -v_reserve.amount, p_reservation_id, 'release:' || p_reservation_id, p_note);
  return 'released';
end;
$$;

-- Gives back a charge in full, once.
-- Returns 'refunded', 'already_refunded' or 'not_charged'.
create function public.refund_charge(p_reservation_id uuid, p_note text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reserve public.credit_ledger := private.lock_reservation(p_reservation_id);
begin
  if not private.has_entry('charge', p_reservation_id) then
    return 'not_charged';
  end if;
  if private.has_entry('refund', p_reservation_id) then
    return 'already_refunded';
  end if;

  insert into public.credit_ledger (user_id, kind, amount, reservation_id, idempotency_key, note)
  values (v_reserve.user_id, 'refund', -v_reserve.amount, p_reservation_id, 'refund:' || p_reservation_id, p_note);
  return 'refunded';
end;
$$;

-- ---------------------------------------------------------------------------
-- Who may call them. Phase 1 made new functions locked, so we only open these.
-- ---------------------------------------------------------------------------
grant execute on function public.get_my_credits() to authenticated;

-- service_role is our server. Browsers never have its key.
grant execute on function
  public.add_credits(uuid, public.ledger_kind, bigint, text, text),
  public.reserve_credits(uuid, uuid, bigint),
  public.charge_reservation(uuid),
  public.release_reservation(uuid, text),
  public.refund_charge(uuid, text)
to service_role;
