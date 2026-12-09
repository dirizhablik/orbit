-- apply_series_edit: applies a planned list of row writes to a repeating series (insert / update /
-- delete, in order) in one transaction. The two exception unique keys become deferrable so a list can
-- re-key exceptions onto each other's slots (or onto a slot whose row is deleted later in the list);
-- the function defers them, so they are checked once at the end.
-- Rollback: drop function public.apply_series_edit(jsonb); on public.events drop constraints
-- events_exception_at_key and events_exception_date_key and re-add them as plain unique constraints.

alter table public.events
  drop constraint events_exception_at_key,
  drop constraint events_exception_date_key,
  add constraint events_exception_at_key unique (recurring_event_id, original_start_at)
    deferrable initially immediate,
  add constraint events_exception_date_key unique (recurring_event_id, original_start_date)
    deferrable initially immediate;

create function public.apply_series_edit(p_writes jsonb)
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
          life_area_id = v_new.life_area_id, area_set_by_user = v_new.area_set_by_user,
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
revoke execute on function public.apply_series_edit(jsonb) from public, anon;
grant execute on function public.apply_series_edit(jsonb) to authenticated;
