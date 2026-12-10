-- Stage 6a: habits, habit check-offs, people, checklist items, hidden suggestions; habit kinds in the log.
-- Rollback: drop table public.hidden_suggestions, public.checklist_items, public.people,
--   public.habit_checkoffs, public.habits;  (loses all of their rows)
--   then restore suggestion_log_kind_check to ('meal_fix', 'snack', 'end_late').

create table public.habits (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  life_area_id uuid not null,
  title text not null check (char_length(title) between 1 and 200),
  cadence_kind text not null check (cadence_kind in ('per_week', 'every_days')),
  cadence_n int not null,
  counting text not null check (counting in ('events', 'checkoff', 'both')),
  keyword text check (char_length(keyword) between 1 and 200),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (cadence_kind = 'per_week' and cadence_n between 1 and 14)
    or (cadence_kind = 'every_days' and cadence_n between 1 and 60)
  ),
  unique (owner_id, id),
  foreign key (owner_id, life_area_id) references public.life_areas (owner_id, id)
);

create table public.habit_checkoffs (
  owner_id uuid not null references auth.users (id) on delete cascade,
  habit_id uuid not null,
  date date not null,
  created_at timestamptz not null default now(),
  primary key (owner_id, habit_id, date),
  foreign key (owner_id, habit_id) references public.habits (owner_id, id) on delete cascade
);

create table public.people (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  life_area_id uuid not null,
  name text not null check (char_length(name) between 1 and 200),
  every_days int not null check (every_days between 1 and 90),
  last_seen_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, id),
  foreign key (owner_id, life_area_id) references public.life_areas (owner_id, id)
);

create table public.checklist_items (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  life_area_id uuid not null,
  text text not null check (char_length(text) between 1 and 500),
  done boolean not null default false,
  sort_order int not null check (sort_order >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, id),
  foreign key (owner_id, life_area_id) references public.life_areas (owner_id, id)
);

create table public.hidden_suggestions (
  owner_id uuid not null references auth.users (id) on delete cascade,
  key text not null check (char_length(key) between 1 and 300),
  created_at timestamptz not null default now(),
  primary key (owner_id, key)
);

alter table public.suggestion_log drop constraint suggestion_log_kind_check;
alter table public.suggestion_log add constraint suggestion_log_kind_check
  check (kind in ('meal_fix', 'snack', 'end_late', 'habit_slot', 'habit_track'));

create trigger habits_set_updated_at before update on public.habits
  for each row execute function public.set_updated_at();
create trigger people_set_updated_at before update on public.people
  for each row execute function public.set_updated_at();
create trigger checklist_items_set_updated_at before update on public.checklist_items
  for each row execute function public.set_updated_at();

alter table public.habits enable row level security;
alter table public.habit_checkoffs enable row level security;
alter table public.people enable row level security;
alter table public.checklist_items enable row level security;
alter table public.hidden_suggestions enable row level security;

do $$
declare
  t text;
begin
  foreach t in array array['habits', 'habit_checkoffs', 'people', 'checklist_items',
    'hidden_suggestions'] loop
    execute format('create policy "owners read" on public.%I for select to authenticated
      using ((select auth.uid()) = owner_id)', t);
    execute format('create policy "owners insert" on public.%I for insert to authenticated
      with check ((select auth.uid()) = owner_id)', t);
    execute format('create policy "owners delete" on public.%I for delete to authenticated
      using ((select auth.uid()) = owner_id)', t);
  end loop;
  -- Hidden suggestions are only added and removed, never edited.
  foreach t in array array['habits', 'habit_checkoffs', 'people', 'checklist_items'] loop
    execute format('create policy "owners update" on public.%I for update to authenticated
      using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id)', t);
  end loop;
end $$;

-- Least privilege, as in 20261204000000: RLS filters rows, grants limit operations.
revoke all on public.habits, public.habit_checkoffs, public.people, public.checklist_items,
  public.hidden_suggestions from anon;
revoke truncate, references, trigger on public.habits, public.habit_checkoffs, public.people,
  public.checklist_items, public.hidden_suggestions from authenticated;
revoke update on public.hidden_suggestions from authenticated;
