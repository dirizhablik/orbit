-- Stage 4a: task length, the event -> task link, task column grants, restore_event carries the link.
-- Rollback: drop function public.upsert_synced_tasks(jsonb); drop index public.events_task_id;
--   alter table public.events drop column task_id;
--   alter table public.tasks drop constraint tasks_owner_id_id_key, drop column estimate_minutes;
--   grant update on public.tasks to authenticated; then re-create restore_event from
--   20261209000001_restore_event.sql.

alter table public.tasks
  add column estimate_minutes int
    check (estimate_minutes between 15 and 480 and estimate_minutes % 15 = 0),
  add constraint tasks_owner_id_id_key unique (owner_id, id);

alter table public.events add column task_id uuid;
alter table public.events
  add foreign key (owner_id, task_id) references public.tasks (owner_id, id)
    on delete set null (task_id);
create unique index events_task_id on public.events (task_id) where task_id is not null;

-- Only the columns the app edits: never source, external_id, calendar_source_id, owner_id.
-- Sync's upsert (upsert_synced_tasks, below) sets title and the due columns, which stay granted.
revoke update on public.tasks from authenticated;
grant update (title, life_area_id, estimate_minutes, due_at, due_date, due_time_zone, status,
  completed_at) on public.tasks to authenticated;

create or replace function public.restore_event(p_event jsonb, p_import_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
begin
  if v_owner is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;

  -- One-offs only: no rule and no series columns are read. The JSON's owner_id is ignored.
  insert into public.events (id, owner_id, start_at, end_at, time_zone, start_date, end_date,
    title, notes, location, meeting_link, busy, cancelled, life_area_id, area_set_by_user,
    task_id, created_at, updated_at)
  select e.id, v_owner, e.start_at, e.end_at, e.time_zone, e.start_date, e.end_date,
    e.title, e.notes, e.location, e.meeting_link, e.busy, e.cancelled, e.life_area_id,
    e.area_set_by_user, e.task_id, least(e.created_at, now() - interval '1 millisecond'), now()
  from jsonb_populate_record(null::public.events, p_event) e;

  if p_import_id is not null then
    update public.imports set event_id = (p_event ->> 'id')::uuid
    where id = p_import_id and owner_id = v_owner and event_id is null;
  end if;
end;
$$;

-- Canvas sync upsert. PostgREST's upsert would SET every payload column (source, external_id...),
-- which the column grants above refuse; this updates only title and the due columns, so a
-- user's estimate, status and area survive a re-sync. Owner comes from the session.
create function public.upsert_synced_tasks(p_rows jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_count integer;
begin
  if v_owner is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;

  insert into public.tasks (owner_id, source, calendar_source_id, external_id, title,
    due_at, due_date, due_time_zone)
  select v_owner, 'canvas', t.calendar_source_id, t.external_id, t.title,
    t.due_at, t.due_date, t.due_time_zone
  from jsonb_populate_recordset(null::public.tasks, p_rows) t
  on conflict (owner_id, calendar_source_id, external_id) do update
    set title = excluded.title, due_at = excluded.due_at, due_date = excluded.due_date,
      due_time_zone = excluded.due_time_zone;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke execute on function public.upsert_synced_tasks(jsonb) from public, anon;
grant execute on function public.upsert_synced_tasks(jsonb) to authenticated;
