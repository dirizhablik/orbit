-- import_events takes the owner, so the daily sync job (service role, no auth.uid()) can call it.
-- Rollback: drop function public.import_events(uuid, jsonb, jsonb, uuid[]) and re-create the
-- three-argument version from 20261208000000_orbit_owns_events.sql (owner = auth.uid()).

drop function public.import_events(jsonb, jsonb, uuid[]);

create function public.import_events(p_owner uuid, p_events jsonb, p_imports jsonb, p_replace uuid[])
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

  -- Unedited events the caller asked to replace (rows of imports keep event_id null via the FK).
  delete from public.events
  where owner_id = p_owner and id = any (coalesce(p_replace, '{}')) and updated_at = created_at;

  -- Events whose imports key is already seen are dropped, and so are exceptions of dropped series.
  select coalesce(array_agg(i.event_id), '{}') into v_dup
  from jsonb_populate_recordset(null::public.imports, p_imports) i
  join public.imports x
    on x.owner_id = p_owner and x.provider = i.provider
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
    select coalesce(e.id, gen_random_uuid()), p_owner, e.start_at, e.end_at, e.time_zone,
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
  select p_owner, i.provider, i.calendar_external_id, i.calendar_source_id, i.calendar_name,
    i.external_id, i.ical_uid, case when i.event_id = any (v_dup) then null else i.event_id end
  from jsonb_populate_recordset(null::public.imports, p_imports) i
  on conflict (owner_id, provider, calendar_external_id, external_id) do nothing;

  return v_total;
end;
$$;
revoke execute on function public.import_events(uuid, jsonb, jsonb, uuid[]) from public, anon;
grant execute on function public.import_events(uuid, jsonb, jsonb, uuid[]) to authenticated, service_role;
