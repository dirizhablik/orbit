-- Stage 3b: events become Orbit's own (Google and Canvas are only sources); repeat rules on events;
-- an `imports` "seen" table; import_events() writes a sync batch atomically.
-- Rollback: drop function public.import_events; drop table public.imports; on public.events drop the
-- new columns and constraints (recurrence, recurring_event_id, original_start_*, area_set_by_user,
-- events_owner_id_id_key) and re-add source, calendar_source_id, external_id, ical_uid, etag with
-- their checks. Deleted synced events and cleared sync tokens are not restored (re-syncable).

-- Data step, before the column drops. No synced row can have been edited (3a is read-only), and the
-- stored rows are single occurrences, so they are deleted and re-imported fresh as series.
delete from public.events where source <> 'orbit';
update public.calendar_sources set sync_token = null, etag = null, window_pulled_at = null;

alter table public.events
  drop constraint events_source_consistent,
  drop constraint events_owner_id_calendar_source_id_external_id_key;
drop index public.events_calendar_source;
alter table public.events
  drop column source,
  drop column calendar_source_id,
  drop column external_id,
  drop column ical_uid,
  drop column etag;

alter table public.events
  add column recurrence text,
  add column recurring_event_id uuid,
  add column original_start_at timestamptz,
  add column original_start_date date,
  add column area_set_by_user boolean not null default false,
  add constraint events_owner_id_id_key unique (owner_id, id), -- target of same-owner foreign keys
  add constraint events_series_or_exception check (recurrence is null or recurring_event_id is null),
  -- An exception has exactly one original start, in the same shape as its own timing; others have none.
  add constraint events_original_start_shape check (
    (recurring_event_id is null and original_start_at is null and original_start_date is null)
    or (recurring_event_id is not null and original_start_at is not null
      and original_start_date is null and start_at is not null)
    or (recurring_event_id is not null and original_start_date is not null
      and original_start_at is null and start_date is not null)
  ),
  add constraint events_recurring_event_fkey foreign key (owner_id, recurring_event_id)
    references public.events (owner_id, id) on delete cascade,
  add constraint events_exception_at_key unique (recurring_event_id, original_start_at),
  add constraint events_exception_date_key unique (recurring_event_id, original_start_date);

create table public.imports (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  provider text not null check (provider in ('google', 'canvas')),
  calendar_external_id text not null,
  calendar_source_id uuid,
  calendar_name text not null,
  external_id text not null,
  ical_uid text,
  event_id uuid,
  imported_at timestamptz not null default now(),
  unique (owner_id, provider, calendar_external_id, external_id),
  foreign key (owner_id, event_id) references public.events (owner_id, id)
    on delete set null (event_id),
  foreign key (owner_id, calendar_source_id) references public.calendar_sources (owner_id, id)
    on delete set null (calendar_source_id)
);
create index imports_owner_ical_uid on public.imports (owner_id, ical_uid);
create index imports_event on public.imports (event_id);
create index imports_calendar_source on public.imports (calendar_source_id);

alter table public.imports enable row level security;
create policy "owners read" on public.imports for select to authenticated
  using ((select auth.uid()) = owner_id);
create policy "owners insert" on public.imports for insert to authenticated
  with check ((select auth.uid()) = owner_id);
create policy "owners update" on public.imports for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy "owners delete" on public.imports for delete to authenticated
  using ((select auth.uid()) = owner_id);

-- Least privilege: the key columns of a "seen" row never change.
revoke all on public.imports from anon, authenticated;
grant select, insert, delete on public.imports to authenticated;
grant update (event_id, calendar_source_id, calendar_name) on public.imports to authenticated;

-- One sync batch, atomically. Security invoker: RLS applies, owner_id is forced to the caller.
create function public.import_events(p_events jsonb, p_imports jsonb, p_replace uuid[])
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_dup uuid[];
  v_count integer;
  v_total integer := 0;
begin
  if v_owner is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  -- Two concurrent syncs for one user serialize.
  perform pg_advisory_xact_lock(hashtext(v_owner::text));

  -- Unedited events the caller asked to replace (rows of imports keep event_id null via the FK).
  delete from public.events
  where owner_id = v_owner and id = any (coalesce(p_replace, '{}')) and updated_at = created_at;

  -- Events whose imports key is already seen are dropped, and so are exceptions of dropped series.
  select coalesce(array_agg(i.event_id), '{}') into v_dup
  from jsonb_populate_recordset(null::public.imports, p_imports) i
  join public.imports x
    on x.owner_id = v_owner and x.provider = i.provider
    and x.calendar_external_id = i.calendar_external_id and x.external_id = i.external_id
  where i.event_id is not null;
  v_dup := v_dup || coalesce(array(
    select e.id from jsonb_populate_recordset(null::public.events, p_events) e
    where e.recurring_event_id = any (v_dup)
  ), '{}');

  -- Series and one-offs first, then exceptions (they reference series).
  for pass in 0..1 loop
    insert into public.events (id, owner_id, start_at, end_at, time_zone, start_date, end_date,
      title, notes, location, busy, cancelled, life_area_id, recurrence, recurring_event_id,
      original_start_at, original_start_date, area_set_by_user)
    select coalesce(e.id, gen_random_uuid()), v_owner, e.start_at, e.end_at, e.time_zone,
      e.start_date, e.end_date, e.title, e.notes, e.location, coalesce(e.busy, true),
      coalesce(e.cancelled, false), e.life_area_id, e.recurrence, e.recurring_event_id,
      e.original_start_at, e.original_start_date, coalesce(e.area_set_by_user, false)
    from jsonb_populate_recordset(null::public.events, p_events) e
    where (e.recurring_event_id is not null) = (pass = 1) and (e.id is null or e.id <> all (v_dup));
    get diagnostics v_count = row_count;
    v_total := v_total + v_count;
  end loop;

  insert into public.imports (owner_id, provider, calendar_external_id, calendar_source_id,
    calendar_name, external_id, ical_uid, event_id)
  select v_owner, i.provider, i.calendar_external_id, i.calendar_source_id, i.calendar_name,
    i.external_id, i.ical_uid, case when i.event_id = any (v_dup) then null else i.event_id end
  from jsonb_populate_recordset(null::public.imports, p_imports) i
  on conflict (owner_id, provider, calendar_external_id, external_id) do nothing;

  return v_total;
end;
$$;
revoke execute on function public.import_events(jsonb, jsonb, uuid[]) from public, anon;
grant execute on function public.import_events(jsonb, jsonb, uuid[]) to authenticated;
