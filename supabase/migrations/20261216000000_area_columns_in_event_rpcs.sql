-- Stage 6b: apply_series_edit's update branch and restore_event also write the event's "also" area
-- and guess state (added in 20261215000000_ask_orbit.sql), so series edits, their Undo, and an
-- Undo of a delete keep them. Bodies otherwise unchanged.
-- Rollback: re-run the apply_series_edit body from 20261210000000_apply_series_edit.sql and the
--   restore_event body from 20261211000000_tasks_inbox.sql.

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
          life_area_id = v_new.life_area_id, also_life_area_id = v_new.also_life_area_id,
          area_guess = v_new.area_guess, area_set_by_user = v_new.area_set_by_user,
          location = v_new.location, meeting_link = v_new.meeting_link, notes = v_new.notes,
          busy = v_new.busy, cancelled = v_new.cancelled, recurrence = v_new.recurrence,
          recurring_event_id = v_new.recurring_event_id,
          original_start_at = v_new.original_start_at,
          original_start_date = v_new.original_start_date,
          updated_at = now()
        where id = v_old.id and owner_id = v_owner;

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
    title, notes, location, meeting_link, busy, cancelled, life_area_id, also_life_area_id,
    area_guess, area_set_by_user,
    task_id, created_at, updated_at)
  select e.id, v_owner, e.start_at, e.end_at, e.time_zone, e.start_date, e.end_date,
    e.title, e.notes, e.location, e.meeting_link, e.busy, e.cancelled, e.life_area_id,
    e.also_life_area_id, e.area_guess,
    e.area_set_by_user, e.task_id, least(e.created_at, now() - interval '1 millisecond'), now()
  from jsonb_populate_record(null::public.events, p_event) e;

  if p_import_id is not null then
    update public.imports set event_id = (p_event ->> 'id')::uuid
    where id = p_import_id and owner_id = v_owner and event_id is null;
  end if;
end;
$$;
