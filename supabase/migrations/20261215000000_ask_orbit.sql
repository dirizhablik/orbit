-- Stage 6b: area examples, an "also" area and a guess state on events; routine and ask log kinds.
-- Rollback: drop table public.area_examples;  alter table public.events drop column area_guess,
--   drop column also_life_area_id;  (loses those values)
--   restore events_set_updated_at from 20261208000002_events_auto_area_not_an_edit.sql;
--   restore suggestion_log_kind_check to the 6a list and suggestion_log_outcome_check to
--   ('accepted', 'dismissed', 'ignored').

create table public.area_examples (
  owner_id uuid not null references auth.users (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 300),
  life_area_id uuid,
  also_life_area_id uuid,
  vector real[] not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (owner_id, title),
  check (also_life_area_id <> life_area_id),
  foreign key (owner_id, life_area_id) references public.life_areas (owner_id, id)
    on delete set null (life_area_id),
  foreign key (owner_id, also_life_area_id) references public.life_areas (owner_id, id)
    on delete set null (also_life_area_id)
);

create trigger area_examples_set_updated_at before update on public.area_examples
  for each row execute function public.set_updated_at();

alter table public.area_examples enable row level security;
create policy "owners read" on public.area_examples for select to authenticated
  using ((select auth.uid()) = owner_id);
create policy "owners insert" on public.area_examples for insert to authenticated
  with check ((select auth.uid()) = owner_id);
create policy "owners update" on public.area_examples for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy "owners delete" on public.area_examples for delete to authenticated
  using ((select auth.uid()) = owner_id);

revoke all on public.area_examples from anon;
revoke truncate, references, trigger on public.area_examples from authenticated;

alter table public.events
  add column also_life_area_id uuid,
  add column area_guess text check (area_guess in ('confident', 'unsure', 'none')),
  add constraint events_also_differs check (also_life_area_id <> life_area_id),
  add constraint events_also_life_area_fkey foreign key (owner_id, also_life_area_id)
    references public.life_areas (owner_id, id) on delete set null (also_life_area_id);
create index events_also_life_area on public.events (also_life_area_id);

-- An area answer (either area, the guess state, the user flag) is not an edit: keep the old stamp
-- so import_events can still replace an imported event.
create or replace function public.events_set_updated_at() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  area_cols constant text[] := array['life_area_id', 'also_life_area_id', 'area_guess',
    'area_set_by_user', 'updated_at'];
begin
  if to_jsonb(new) - area_cols = to_jsonb(old) - area_cols then
    new.updated_at = old.updated_at;
  else
    new.updated_at = now();
  end if;
  return new;
end;
$$;

alter table public.suggestion_log drop constraint suggestion_log_kind_check;
alter table public.suggestion_log add constraint suggestion_log_kind_check
  check (kind in ('meal_fix', 'snack', 'end_late', 'habit_slot', 'habit_track', 'routine', 'ask'));
alter table public.suggestion_log drop constraint suggestion_log_outcome_check;
alter table public.suggestion_log add constraint suggestion_log_outcome_check
  check (outcome in ('accepted', 'dismissed', 'ignored', 'ai', 'rules'));
