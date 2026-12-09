-- Stage 5: routine settings, places, walk times, meal changes, notice dismissals, suggestion log.
-- Rollback: drop table public.suggestion_log, public.notice_dismissals, public.basic_overrides,
--   public.place_walks, public.places, public.routine_settings;  (loses all of their rows)

create table public.routine_settings (
  owner_id uuid primary key references auth.users (id) on delete cascade,
  settings jsonb not null,
  updated_at timestamptz not null default now()
);

create table public.places (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 200),
  key text not null check (char_length(key) between 1 and 200),
  is_home boolean not null default false,
  address text check (char_length(address) <= 500),
  lat double precision,
  lng double precision,
  source text not null check (source in ('seen', 'you')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, key),
  unique (owner_id, id)
);
create unique index places_one_home on public.places (owner_id) where is_home;

create table public.place_walks (
  owner_id uuid not null references auth.users (id) on delete cascade,
  place_a uuid not null,
  place_b uuid not null,
  minutes int not null check (minutes between 1 and 180),
  source text not null check (source in ('maps', 'you')),
  updated_at timestamptz not null default now(),
  primary key (owner_id, place_a, place_b),
  check (place_a < place_b),
  foreign key (owner_id, place_a) references public.places (owner_id, id) on delete cascade,
  foreign key (owner_id, place_b) references public.places (owner_id, id) on delete cascade
);

create table public.basic_overrides (
  owner_id uuid not null references auth.users (id) on delete cascade,
  date date not null,
  meal text not null check (meal in ('breakfast', 'lunch', 'dinner')),
  skipped boolean not null default false,
  moved_minute int check (moved_minute between 0 and 1439),
  primary key (owner_id, date, meal),
  check (skipped or moved_minute is not null)
);

create table public.notice_dismissals (
  owner_id uuid not null references auth.users (id) on delete cascade,
  notice_id text not null check (char_length(notice_id) between 1 and 200),
  date date not null,
  created_at timestamptz not null default now(),
  primary key (owner_id, notice_id, date)
);

create table public.suggestion_log (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('meal_fix', 'snack', 'end_late')),
  life_area_id uuid references public.life_areas (id) on delete set null,
  weekday smallint not null check (weekday between 0 and 6),
  hour smallint not null check (hour between 0 and 23),
  outcome text not null check (outcome in ('accepted', 'dismissed', 'ignored')),
  date date not null,
  created_at timestamptz not null default now()
);

create trigger routine_settings_set_updated_at before update on public.routine_settings
  for each row execute function public.set_updated_at();
create trigger places_set_updated_at before update on public.places
  for each row execute function public.set_updated_at();
create trigger place_walks_set_updated_at before update on public.place_walks
  for each row execute function public.set_updated_at();

alter table public.routine_settings enable row level security;
alter table public.places enable row level security;
alter table public.place_walks enable row level security;
alter table public.basic_overrides enable row level security;
alter table public.notice_dismissals enable row level security;
alter table public.suggestion_log enable row level security;

do $$
declare
  t text;
begin
  foreach t in array array['routine_settings', 'places', 'place_walks', 'basic_overrides',
    'notice_dismissals'] loop
    execute format('create policy "owners read" on public.%I for select to authenticated
      using ((select auth.uid()) = owner_id)', t);
    execute format('create policy "owners insert" on public.%I for insert to authenticated
      with check ((select auth.uid()) = owner_id)', t);
    execute format('create policy "owners update" on public.%I for update to authenticated
      using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id)', t);
    execute format('create policy "owners delete" on public.%I for delete to authenticated
      using ((select auth.uid()) = owner_id)', t);
  end loop;
end $$;

-- The log is append-only for the app: insert and read, never change or delete.
create policy "owners read" on public.suggestion_log for select to authenticated
  using ((select auth.uid()) = owner_id);
create policy "owners insert" on public.suggestion_log for insert to authenticated
  with check ((select auth.uid()) = owner_id);

-- Least privilege, as in 20261204000000: RLS filters rows, grants limit operations.
revoke all on public.routine_settings, public.places, public.place_walks, public.basic_overrides,
  public.notice_dismissals, public.suggestion_log from anon;
revoke truncate, references, trigger on public.routine_settings, public.places,
  public.place_walks, public.basic_overrides, public.notice_dismissals,
  public.suggestion_log from authenticated;
revoke update, delete on public.suggestion_log from authenticated;
