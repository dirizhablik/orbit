-- Stage 7b: the event RPCs write an event's extras into event_extra_areas. Their event JSON carries
-- `extra_area_ids` (a list, not a column: jsonb_populate_record ignores it); each writes the extras
-- after the event row, since an extra needs the row's main area. Then the one-extra columns go.
-- Rollback (an event or example keeps only one extra; the others are lost):
--   alter table public.events add column also_life_area_id uuid,
--     add constraint events_also_differs check (also_life_area_id <> life_area_id),
--     add constraint events_also_life_area_fkey foreign key (owner_id, also_life_area_id)
--       references public.life_areas (owner_id, id) on delete set null (also_life_area_id);
--   create index events_also_life_area on public.events (also_life_area_id);
--   alter table public.area_examples add column also_life_area_id uuid,
--     add check (also_life_area_id <> life_area_id),
--     add foreign key (owner_id, also_life_area_id) references public.life_areas (owner_id, id)
--       on delete set null (also_life_area_id);
--   re-run events_set_updated_at from 20261215000000_ask_orbit.sql first, so the copy-back below
--   does not bump updated_at (unedited Canvas copies would count as edited).
--   update public.events e set also_life_area_id = (select min(x.life_area_id::text)::uuid
--     from public.event_extra_areas x where x.event_id = e.id);
--   update public.area_examples a set also_life_area_id = (select min(x.life_area_id::text)::uuid
--     from public.area_example_extras x where x.owner_id = a.owner_id and x.title = a.title);
--   then re-run apply_series_edit and restore_event from
--   20261216000000_area_columns_in_event_rpcs.sql, and import_events from
--   20261217000000_import_events_area_columns.sql.

-- Copy anything written to the old columns since 20261228000000.
insert into public.event_extra_areas (owner_id, event_id, life_area_id)
select owner_id, id, also_life_area_id from public.events
where also_life_area_id is not null and life_area_id is not null
on conflict do nothing;

insert into public.area_example_extras (owner_id, title, life_area_id)
select owner_id, title, also_life_area_id from public.area_examples
where also_life_area_id is not null and life_area_id is not null
on conflict do nothing;

drop index public.events_also_life_area;
alter table public.events
  drop constraint events_also_differs,
  drop constraint events_also_life_area_fkey,
  drop column also_life_area_id;
alter table public.area_examples
  drop constraint area_examples_check,
  drop constraint area_examples_owner_id_also_life_area_id_fkey,
  drop column also_life_area_id;

-- An area answer (the main area, the guess state, the user flag) is not an edit: keep the old stamp
-- so import_events can still replace an imported event. Extras live in their own table.
create or replace function public.events_set_updated_at() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  area_cols constant text[] := array['life_area_id', 'area_guess', 'area_set_by_user', 'updated_at'];
begin
  if to_jsonb(new) - area_cols = to_jsonb(old) - area_cols then
    new.updated_at = old.updated_at;
  else
    new.updated_at = now();
  end if;
  return new;
end;
$$;

create or replace function public.apply_series_edit(p_writes jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  w jsonb;
  v_old public.events;
  v_new public.events;
  v_import text;
begin
  if v_owner is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;

  set constraints public.events_exception_at_key, public.events_exception_date_key deferred;

  for w in select * from jsonb_array_elements(p_writes) loop
    case w ->> 'op'
      when 'insert' then
        -- The JSON's owner_id is ignored. created_at is kept for Undo, always before updated_at,
        -- so an inserted row counts as edited.
        v_new := jsonb_populate_record(null::public.events, w -> 'row');
        v_new.owner_id := v_owner;
        v_new.created_at := least(coalesce(v_new.created_at, now()), now() - interval '1 millisecond');
        v_new.updated_at := now();
        insert into public.events select v_new.*;
        perform public.set_event_extras(array[v_new.id],
          array(select jsonb_array_elements_text(coalesce(w -> 'row' -> 'extra_area_ids', '[]')))::uuid[]);
        for v_import in select jsonb_array_elements_text(coalesce(w -> 'importIds', '[]'::jsonb)) loop
          update public.imports set event_id = v_new.id
          where id = v_import::uuid and owner_id = v_owner and event_id is null;
        end loop;

      when 'update' then
        select * into v_old from public.events
        where id = (w ->> 'id')::uuid and owner_id = v_owner;
        if not found then
          raise exception 'event not found' using errcode = 'P0002';
        end if;
        -- Keys absent from fields keep the stored value (jsonb_populate_record falls back to v_old).
        v_new := jsonb_populate_record(v_old, w -> 'fields');
        update public.events set
          title = v_new.title, start_at = v_new.start_at, end_at = v_new.end_at,
          time_zone = v_new.time_zone, start_date = v_new.start_date, end_date = v_new.end_date,
          life_area_id = v_new.life_area_id,
          area_guess = v_new.area_guess, area_set_by_user = v_new.area_set_by_user,
          location = v_new.location, meeting_link = v_new.meeting_link, notes = v_new.notes,
          busy = v_new.busy, cancelled = v_new.cancelled, recurrence = v_new.recurrence,
          recurring_event_id = v_new.recurring_event_id,
          original_start_at = v_new.original_start_at,
          original_start_date = v_new.original_start_date,
          updated_at = now()
        where id = v_old.id and owner_id = v_owner;
        -- Absent, the extras stay (minus a new main, which events_extras_follow_main drops).
        if w -> 'fields' ? 'extra_area_ids' then
          perform public.set_event_extras(array[v_old.id],
            array(select jsonb_array_elements_text(w -> 'fields' -> 'extra_area_ids'))::uuid[]);
        end if;

      when 'delete' then
        delete from public.events where id = (w ->> 'id')::uuid and owner_id = v_owner;
        if not found then
          raise exception 'event not found' using errcode = 'P0002';
        end if;

      else
        raise exception 'unknown op' using errcode = '22023';
    end case;
  end loop;
end;
$$;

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
    title, notes, location, meeting_link, busy, cancelled, life_area_id,
    area_guess, area_set_by_user,
    task_id, created_at, updated_at)
  select e.id, v_owner, e.start_at, e.end_at, e.time_zone, e.start_date, e.end_date,
    e.title, e.notes, e.location, e.meeting_link, e.busy, e.cancelled, e.life_area_id,
    e.area_guess,
    e.area_set_by_user, e.task_id, least(e.created_at, now() - interval '1 millisecond'), now()
  from jsonb_populate_record(null::public.events, p_event) e;

  perform public.set_event_extras(array[(p_event ->> 'id')::uuid],
    array(select jsonb_array_elements_text(coalesce(p_event -> 'extra_area_ids', '[]')))::uuid[]);

  if p_import_id is not null then
    update public.imports set event_id = (p_event ->> 'id')::uuid
    where id = p_import_id and owner_id = v_owner and event_id is null;
  end if;
end;
$$;

create or replace function public.import_events(p_owner uuid, p_events jsonb, p_imports jsonb, p_replace uuid[])
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_dup uuid[];
  v_count integer;
  v_total integer := 0;
begin
  -- A signed-in caller acts only for themselves; without a session only the service role may.
  if auth.uid() is not null then
    if p_owner is distinct from auth.uid() then
      raise exception 'owner mismatch' using errcode = '42501';
    end if;
  elsif auth.role() is distinct from 'service_role' then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  -- Two concurrent syncs for one user serialize.
  perform pg_advisory_xact_lock(hashtext(p_owner::text));

  -- Unedited Canvas copies the caller asked to replace (their imports rows keep event_id null
  -- via the FK). Any other event is never deleted by a sync.
  delete from public.events ev
  where ev.owner_id = p_owner and ev.id = any (coalesce(p_replace, '{}'))
    and ev.updated_at = ev.created_at
    and exists (
      select 1 from public.imports x
      where x.owner_id = p_owner and x.event_id = ev.id and x.provider = 'canvas'
    );

  -- Events whose imports key is already seen are dropped.
  select coalesce(array_agg(i.event_id), '{}') into v_dup
  from jsonb_populate_recordset(null::public.imports, p_imports) i
  join public.imports x
    on x.owner_id = p_owner and x.provider = i.provider
    and x.calendar_external_id = i.calendar_external_id and x.external_id = i.external_id
  where i.event_id is not null;
  -- So are exceptions for an original start their stored series already has (a new id for it).
  v_dup := v_dup || coalesce(array(
    select e.id from jsonb_populate_recordset(null::public.events, p_events) e
    where e.recurring_event_id is not null and exists (
      select 1 from public.events x
      where x.owner_id = p_owner and x.recurring_event_id = e.recurring_event_id
        and (x.original_start_at = e.original_start_at
          or x.original_start_date = e.original_start_date)
    )
  ), '{}');
  -- And exceptions of dropped series.
  v_dup := v_dup || coalesce(array(
    select e.id from jsonb_populate_recordset(null::public.events, p_events) e
    where e.recurring_event_id = any (v_dup)
  ), '{}');

  -- Series and one-offs first, then exceptions (they reference series).
  for pass in 0..1 loop
    insert into public.events (id, owner_id, start_at, end_at, time_zone, start_date, end_date,
      title, notes, location, busy, cancelled, life_area_id, recurrence, recurring_event_id,
      original_start_at, original_start_date, area_set_by_user, meeting_link, area_guess)
    select coalesce(e.id, gen_random_uuid()), p_owner, e.start_at, e.end_at, e.time_zone,
      e.start_date, e.end_date, e.title, e.notes, e.location, coalesce(e.busy, true),
      coalesce(e.cancelled, false), e.life_area_id, e.recurrence, e.recurring_event_id,
      e.original_start_at, e.original_start_date, coalesce(e.area_set_by_user, false), e.meeting_link,
      e.area_guess
    from jsonb_populate_recordset(null::public.events, p_events) e
    where (e.recurring_event_id is not null) = (pass = 1) and (e.id is null or e.id <> all (v_dup));
    get diagnostics v_count = row_count;
    v_total := v_total + v_count;
  end loop;

  -- Each new event's extras (set_event_extras needs a session; the daily job has none). Never the
  -- main, none without one.
  insert into public.event_extra_areas (owner_id, event_id, life_area_id)
  select distinct p_owner, ev.id, x.id::uuid
  from jsonb_array_elements(p_events) j
  cross join jsonb_array_elements_text(coalesce(j -> 'extra_area_ids', '[]')) x (id)
  join public.events ev on ev.owner_id = p_owner and ev.id = (j ->> 'id')::uuid
  where ev.id <> all (v_dup) and ev.life_area_id is not null and ev.life_area_id <> x.id::uuid;

  insert into public.imports (owner_id, provider, calendar_external_id, calendar_source_id,
    calendar_name, external_id, ical_uid, event_id)
  select p_owner, i.provider, i.calendar_external_id, i.calendar_source_id, i.calendar_name,
    i.external_id, i.ical_uid, case when i.event_id = any (v_dup) then null else i.event_id end
  from jsonb_populate_recordset(null::public.imports, p_imports) i
  on conflict (owner_id, provider, calendar_external_id, external_id) do nothing;

  return v_total;
end;
$$;
