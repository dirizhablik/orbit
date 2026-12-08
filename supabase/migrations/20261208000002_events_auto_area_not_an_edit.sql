-- An automatic life-area write (a calendar's default area re-colouring imported events) is not an
-- edit: updated_at stays equal to created_at, so import_events can still replace the event.
-- Rollback: drop trigger events_set_updated_at on public.events; drop function
-- public.events_set_updated_at; create trigger events_set_updated_at before update on public.events
-- for each row execute function public.set_updated_at();

create function public.events_set_updated_at() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Only life_area_id (and updated_at) changed, and the area is not user-set: keep the old stamp.
  if not new.area_set_by_user
    and to_jsonb(new) - 'life_area_id' - 'updated_at' = to_jsonb(old) - 'life_area_id' - 'updated_at'
  then
    new.updated_at = old.updated_at;
  else
    new.updated_at = now();
  end if;
  return new;
end;
$$;
revoke execute on function public.events_set_updated_at() from public, anon, authenticated;

drop trigger events_set_updated_at on public.events;
create trigger events_set_updated_at before update on public.events
  for each row execute function public.events_set_updated_at();
