-- restore_event: undo of a deleted one-off. Re-inserts it with its id, counted as edited
-- (updated_at > created_at) so a later import_events never replaces it, and re-links its imports row.
-- Rollback: drop function public.restore_event(jsonb, uuid);

create function public.restore_event(p_event jsonb, p_import_id uuid)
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
    created_at, updated_at)
  select e.id, v_owner, e.start_at, e.end_at, e.time_zone, e.start_date, e.end_date,
    e.title, e.notes, e.location, e.meeting_link, e.busy, e.cancelled, e.life_area_id,
    e.area_set_by_user, least(e.created_at, now() - interval '1 millisecond'), now()
  from jsonb_populate_record(null::public.events, p_event) e;

  if p_import_id is not null then
    update public.imports set event_id = (p_event ->> 'id')::uuid
    where id = p_import_id and owner_id = v_owner and event_id is null;
  end if;
end;
$$;
revoke execute on function public.restore_event(jsonb, uuid) from public, anon;
grant execute on function public.restore_event(jsonb, uuid) to authenticated;
