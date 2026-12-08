-- events.meeting_link: an http(s) join link (Google Meet, Zoom), filled from Google on import.
-- Rollback: re-run the create function from 20261208000003_import_events_skip_taken_exceptions.sql,
-- then `alter table public.events drop column meeting_link;`.

alter table public.events add column meeting_link text;
alter table public.events add constraint events_meeting_link_shape
  check (meeting_link ~* '^https?://\S+$' and char_length(meeting_link) <= 2048);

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
      original_start_at, original_start_date, area_set_by_user, meeting_link)
    select coalesce(e.id, gen_random_uuid()), p_owner, e.start_at, e.end_at, e.time_zone,
      e.start_date, e.end_date, e.title, e.notes, e.location, coalesce(e.busy, true),
      coalesce(e.cancelled, false), e.life_area_id, e.recurrence, e.recurring_event_id,
      e.original_start_at, e.original_start_date, coalesce(e.area_set_by_user, false), e.meeting_link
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
