-- MLPTCG cloud database (Supabase). Run this once in the project's SQL Editor; running it again is safe.
--
-- Accounts use Supabase Auth with a username and password. Supabase needs an email-shaped login name, so the app
-- signs people in as "<username>@players.mlptcg.example" (a reserved address that never receives mail). No real
-- email is ever collected.
--
-- Every table has row-level security: each person can only read and change their own rows.

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null check (username ~ '^[A-Za-z0-9_.-]{3,24}$'),
  is_admin boolean not null default false,
  created timestamptz not null default now()
);
create unique index if not exists profiles_username_lower on public.profiles (lower(username));

create table if not exists public.decks (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id text not null check (length(id) between 1 and 64),
  name text not null default '' check (length(name) <= 120),
  data jsonb not null check (pg_column_size(data) < 100000),
  updated timestamptz not null default now(),
  primary key (user_id, id)
);

create table if not exists public.collections (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  cards jsonb not null default '{}'::jsonb check (pg_column_size(cards) < 200000),
  updated timestamptz not null default now()
);

create table if not exists public.prefs (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  key text not null check (key in ('sim_tutorial_done', 'sim_settings', 'theme')),
  value jsonb check (pg_column_size(value) < 8000),
  primary key (user_id, key)
);

alter table public.profiles enable row level security;
alter table public.decks enable row level security;
alter table public.collections enable row level security;
alter table public.prefs enable row level security;

drop policy if exists "own profile" on public.profiles;
create policy "own profile" on public.profiles for select to authenticated using (id = (select auth.uid()));

drop policy if exists "own decks" on public.decks;
create policy "own decks" on public.decks for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists "own collection" on public.collections;
create policy "own collection" on public.collections for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists "own prefs" on public.prefs;
create policy "own prefs" on public.prefs for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- A profile is created with every new account. The very first account becomes the admin.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, username, is_admin)
  values (new.id, new.raw_user_meta_data ->> 'username', not exists (select 1 from public.profiles));
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Let signed-in people use these tables through the Data API (row-level security above still limits them to their
-- own rows). Visitors who aren't signed in get nothing.
revoke all on public.profiles, public.decks, public.collections, public.prefs from anon;
grant select on public.profiles to authenticated;
grant select, insert, update, delete on public.decks, public.collections, public.prefs to authenticated;
