-- expend: the tables, and the rules that keep each account's data its own.
-- run once in Supabase → SQL Editor → New query → paste all of this → Run. safe to run again.

-- categories: yours to add, rename and delete whenever you like
create table if not exists public.categories (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name       text not null check (length(btrim(name)) between 1 and 40),
  created_at timestamptz not null default now()
);
-- no two categories with the same name (ignoring case)
create unique index if not exists categories_user_name on public.categories (user_id, lower(name));

-- periods: the months. a month starts on start_date (payday) and runs until the next one starts
create table if not exists public.periods (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  start_date date not null,
  income     numeric(12, 2) not null default 0 check (income >= 0),
  created_at timestamptz not null default now(),
  unique (user_id, start_date)
);

-- expenses: each spending. which month it's in comes from its date. deleting a category leaves its spendings
-- uncategorized
create table if not exists public.expenses (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name        text not null check (length(btrim(name)) between 1 and 80),
  amount      numeric(12, 2) not null check (amount > 0),
  date        date not null,
  category_id uuid references public.categories (id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists expenses_user_date on public.expenses (user_id, date);

-- settings: one row per account (colour theme, currency)
create table if not exists public.settings (
  user_id    uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- added later (safe to run on a database that already has the tables):
-- a spending can say where it happened, and no longer needs a name
alter table public.expenses add column if not exists location text check (location is null or length(location) <= 120);
alter table public.expenses alter column name drop not null;
-- a spending over several days (a weekend away): its last day. empty = just the one day
alter table public.expenses add column if not exists end_date date check (end_date is null or end_date >= date);
-- the part of a salary that goes straight to savings (the rest is what there is to spend that month)
alter table public.periods add column if not exists saved numeric(12, 2) not null default 0 check (saved >= 0);
-- which month a salary is for (its first day): november's salary can come in at the end of october
alter table public.periods add column if not exists month date;

-- balances: "to spend" and savings, one row per account. kept apart from settings so saving a setting can never
-- overwrite them, and changed by adding to them on the server (nudge_balances), so two devices can't undo each other
create table if not exists public.balances (
  user_id    uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  to_spend   numeric(12, 2) not null default 0,
  savings    numeric(12, 2) not null default 0,
  updated_at timestamptz not null default now()
);

-- add to the balances. d_spend / d_savings are added as they are. spend_amount is a spending (or, below 0, money
-- back): it comes out of "to spend" until that's at zero, the rest out of savings. returns the new balances
create or replace function public.nudge_balances(d_spend numeric default 0, d_savings numeric default 0, spend_amount numeric default 0)
returns public.balances
language plpgsql
security invoker
set search_path = public
as $$
declare
  b public.balances;
  from_spend numeric;
begin
  if auth.uid() is null then
    raise exception 'not logged in';
  end if;
  insert into public.balances (user_id) values (auth.uid()) on conflict (user_id) do nothing;
  select * into b from public.balances where user_id = auth.uid() for update;
  if spend_amount > 0 then
    from_spend := least(spend_amount, greatest(b.to_spend + d_spend, 0));
  else
    from_spend := spend_amount;
  end if;
  update public.balances
     set to_spend = to_spend + d_spend - from_spend,
         savings = savings + d_savings - (spend_amount - from_spend),
         updated_at = now()
   where user_id = auth.uid()
  returning * into b;
  return b;
end $$;
revoke all on function public.nudge_balances(numeric, numeric, numeric) from public, anon;
grant execute on function public.nudge_balances(numeric, numeric, numeric) to authenticated;

-- row-level security: logged-in users read and change only their own rows; logged-out visitors get nothing
do $$
declare t text;
begin
  foreach t in array array['categories', 'periods', 'expenses', 'settings', 'balances'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "own rows" on public.%I', t);
    execute format('create policy "own rows" on public.%I for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id)', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;

-- check: five tables, each with its "own rows" rule
select tablename, policyname, cmd, roles from pg_policies where schemaname = 'public' and tablename in ('categories', 'periods', 'expenses', 'settings', 'balances');
