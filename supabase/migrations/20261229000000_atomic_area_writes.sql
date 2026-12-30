-- Area writes are all-or-nothing: a row's area change and its extras commit together, or neither does.
-- set_guessed_areas: the guess backfill's main area, guess state and extras in one call (it used to be
-- an update, a delete and an insert, so a failed insert lost the extras of an event already marked
-- guessed, never retried). insert_event: the editor's new event and its extras in one call. (The
-- editor's update goes through apply_series_edit's update op, which already writes both at once.)
-- Rollback: drop function public.set_guessed_areas(uuid, jsonb), public.insert_event(jsonb);
--   the app then needs its three-request setAreas and insert-then-set_event_extras back.

-- Each update group is {ids, life_area_id, extra_area_ids, area_guess}. Only the owner's events whose
-- area the user hasn't set change, and only those rows get their extras replaced. Never the main as
-- an extra, none without a main.
create function public.set_guessed_areas(p_owner uuid, p_updates jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  g jsonb;
  v_ids uuid[];
begin
  -- A signed-in caller acts only for themselves; without a session only the service role may.
  if auth.uid() is not null then
    if p_owner is distinct from auth.uid() then
      raise exception 'owner mismatch' using errcode = '42501';
    end if;
  elsif auth.role() is distinct from 'service_role' then
    raise exception 'not signed in' using errcode = '28000';
  end if;

  for g in select * from jsonb_array_elements(p_updates) loop
    with updated as (
      update public.events
      set life_area_id = (g ->> 'life_area_id')::uuid, area_guess = g ->> 'area_guess'
      where owner_id = p_owner and area_set_by_user = false
        and id = any (array(select jsonb_array_elements_text(g -> 'ids'))::uuid[])
      returning id
    )
    select coalesce(array_agg(id), '{}') into v_ids from updated;

    delete from public.event_extra_areas where owner_id = p_owner and event_id = any (v_ids);

    insert into public.event_extra_areas (owner_id, event_id, life_area_id)
    select p_owner, e.id, x.id
    from public.events e
    cross join (
      select distinct jsonb_array_elements_text(coalesce(g -> 'extra_area_ids', '[]'))::uuid as id
    ) x
    where e.owner_id = p_owner and e.id = any (v_ids)
      and e.life_area_id is not null and e.life_area_id <> x.id;
  end loop;
end;
$$;
revoke execute on function public.set_guessed_areas(uuid, jsonb) from public, anon;
grant execute on function public.set_guessed_areas(uuid, jsonb) to authenticated, service_role;

-- One new event of the caller's with its extras. created_at and updated_at take their defaults (the
-- same now()), so the event counts as unedited, as a plain insert does. The JSON's owner_id is ignored.
create function public.insert_event(p_event jsonb)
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

  insert into public.events (id, owner_id, start_at, end_at, time_zone, start_date, end_date,
    title, notes, location, meeting_link, busy, cancelled, life_area_id, area_guess,
    area_set_by_user, recurrence, recurring_event_id, original_start_at, original_start_date,
    task_id)
  select e.id, v_owner, e.start_at, e.end_at, e.time_zone, e.start_date, e.end_date,
    e.title, e.notes, e.location, e.meeting_link, e.busy, e.cancelled, e.life_area_id, e.area_guess,
    e.area_set_by_user, e.recurrence, e.recurring_event_id, e.original_start_at,
    e.original_start_date, e.task_id
  from jsonb_populate_record(null::public.events, p_event) e;

  perform public.set_event_extras(array[(p_event ->> 'id')::uuid],
    array(select jsonb_array_elements_text(coalesce(p_event -> 'extra_area_ids', '[]')))::uuid[]);
end;
$$;
revoke execute on function public.insert_event(jsonb) from public, anon;
grant execute on function public.insert_event(jsonb) to authenticated;
