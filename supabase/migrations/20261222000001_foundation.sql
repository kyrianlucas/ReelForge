-- PHASE 1: FOUNDATION
--
-- Rule for this whole project: everything is locked until we open it.
-- A table needs TWO keys before a user can touch it:
--   1. a GRANT  (may this role use this table or column at all?)
--   2. a POLICY (which rows may this user see or change?)

-- ---------------------------------------------------------------------------
-- 1. Locked by default
-- ---------------------------------------------------------------------------
-- Postgres lets everyone run new functions unless told otherwise. Later phases
-- add functions that move credits, so we switch that off before any exist.
alter default privileges for role postgres
  revoke execute on functions from public;
alter default privileges for role postgres in schema public
  revoke execute on functions from anon, authenticated;
alter default privileges for role postgres in schema public
  revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public
  revoke all on sequences from anon, authenticated;

-- Internal helpers live here. This schema is not reachable through the API.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Profiles: one row per user
-- ---------------------------------------------------------------------------
create type public.account_status as enum ('active', 'flagged', 'suspended');

create table public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  display_name text check (char_length(display_name) between 1 and 50),
  -- Only the server may change this. Users have no permission on this column.
  status       public.account_status not null default 'active',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

alter table public.profiles enable row level security;

grant select on public.profiles to authenticated;
grant update (display_name) on public.profiles to authenticated;
grant select, update on public.profiles to service_role;

create policy "Users can read their own profile"
  on public.profiles for select
  to authenticated
  using ((select auth.uid()) = id);

create policy "Users can edit their own profile"
  on public.profiles for update
  to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- ---------------------------------------------------------------------------
-- 3. Automatic housekeeping
-- ---------------------------------------------------------------------------
-- Create the profile when an account is created. "security definer" means it
-- runs with the owner's rights; the empty search_path stops name hijacking.
create function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id) values (new.id);
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

create function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function private.set_updated_at();
