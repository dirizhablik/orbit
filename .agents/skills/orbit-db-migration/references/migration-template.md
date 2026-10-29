# Migration template

File: `supabase/migrations/<YYYYMMDDHHMMSS>_<snake_name>.sql`

```sql
-- Purpose: <one line>
-- Rollback: see bottom of file. Data-loss risk: <none | describe>

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  notes text check (char_length(notes) <= 10000),
  status text not null default 'todo'
    check (status in ('todo', 'in_progress', 'blocked', 'done', 'cancelled')),
  priority smallint not null default 3 check (priority between 1 and 5),
  deadline_at timestamptz,                -- instant deadline
  deadline_date date,                     -- all-day deadline ...
  deadline_time_zone text,                -- ... resolved in this IANA zone
  estimated_minutes integer check (estimated_minutes >= 0),
  spent_minutes integer not null default 0 check (spent_minutes >= 0),
  life_area_id uuid,
  commitment_id uuid,
  parent_task_id uuid,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- At most one deadline representation; date deadlines carry a zone.
  constraint tasks_deadline_shape check (
    not (deadline_at is not null and deadline_date is not null)
    and ((deadline_date is null) = (deadline_time_zone is null))
  ),
  constraint tasks_completed_consistency check ((status = 'done') = (completed_at is not null)),

  -- Same-owner references: the parent table must expose unique (owner_id, id).
  constraint tasks_life_area_fk foreign key (owner_id, life_area_id)
    references public.life_areas (owner_id, id) on delete set null (life_area_id),
  constraint tasks_parent_fk foreign key (owner_id, parent_task_id)
    references public.tasks (owner_id, id) on delete cascade,
  unique (owner_id, id)
);

create index tasks_owner_status_idx on public.tasks (owner_id, status);
create index tasks_owner_open_deadline_idx on public.tasks (owner_id, deadline_at)
  where status not in ('done', 'cancelled');

-- updated_at maintenance (shared function created once in an earlier migration)
create trigger tasks_set_updated_at before update on public.tasks
  for each row execute function public.set_updated_at();

-- Row-level security: deny by default, owner-only per command.
alter table public.tasks enable row level security;

revoke all on public.tasks from anon;
grant select, insert, update, delete on public.tasks to authenticated;

create policy "tasks_select_own" on public.tasks
  for select to authenticated using ((select auth.uid()) = owner_id);
create policy "tasks_insert_own" on public.tasks
  for insert to authenticated with check ((select auth.uid()) = owner_id);
create policy "tasks_update_own" on public.tasks
  for update to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);
create policy "tasks_delete_own" on public.tasks
  for delete to authenticated using ((select auth.uid()) = owner_id);

-- Rollback (apply as a new forward migration; never edit a shipped file):
-- drop table public.tasks;
```

Notes:

- `(select auth.uid())` is evaluated once per statement, not once per row. This follows
  Supabase's RLS performance guidance.
- `force row level security` also applies policies to the table owner. Supabase's
  `postgres` and `service_role` roles bypass RLS regardless, so do not rely on
  `force` for elevated keys. Rely on keeping those keys out of request paths.
- Shipped migrations are immutable. Fix a mistake with a new migration.
- Keep enums as `text` with `check` constraints unless an ADR chooses Postgres enums.
  Check constraints are easier to evolve.
