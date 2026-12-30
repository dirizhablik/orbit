-- Stage 7b: an event (and an area example) has a main area plus any number of extra areas, kept in
-- join tables. Copies each existing "also" area in. The also_life_area_id columns stay for now; the
-- next migration switches the RPCs and drops them.
-- Rollback: drop trigger events_extras_follow_main on public.events;
--   drop table public.event_extra_areas, public.area_example_extras;
--   drop function public.event_extra_areas_check(), public.events_extras_follow_main(),
--     public.set_event_extras(uuid[], uuid[]), public.set_example_extras(text, uuid[]);
--   (the old columns still hold the first extra until they are dropped)

create table public.event_extra_areas (
  owner_id uuid not null references auth.users (id) on delete cascade,
  event_id uuid not null,
  life_area_id uuid not null,
  primary key (event_id, life_area_id),
  foreign key (owner_id, event_id) references public.events (owner_id, id) on delete cascade,
  foreign key (owner_id, life_area_id) references public.life_areas (owner_id, id) on delete cascade
);
create index event_extra_areas_life_area on public.event_extra_areas (life_area_id);

create table public.area_example_extras (
  owner_id uuid not null references auth.users (id) on delete cascade,
  title text not null,
  life_area_id uuid not null,
  primary key (owner_id, title, life_area_id),
  foreign key (owner_id, title) references public.area_examples (owner_id, title) on delete cascade,
  foreign key (owner_id, life_area_id) references public.life_areas (owner_id, id) on delete cascade
);
create index area_example_extras_life_area on public.area_example_extras (life_area_id);

alter table public.event_extra_areas enable row level security;
create policy "owners read" on public.event_extra_areas for select to authenticated
  using ((select auth.uid()) = owner_id);
create policy "owners insert" on public.event_extra_areas for insert to authenticated
  with check ((select auth.uid()) = owner_id);
create policy "owners update" on public.event_extra_areas for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy "owners delete" on public.event_extra_areas for delete to authenticated
  using ((select auth.uid()) = owner_id);
revoke all on public.event_extra_areas from anon;
revoke truncate, references, trigger on public.event_extra_areas from authenticated;

alter table public.area_example_extras enable row level security;
create policy "owners read" on public.area_example_extras for select to authenticated
  using ((select auth.uid()) = owner_id);
create policy "owners insert" on public.area_example_extras for insert to authenticated
  with check ((select auth.uid()) = owner_id);
create policy "owners update" on public.area_example_extras for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy "owners delete" on public.area_example_extras for delete to authenticated
  using ((select auth.uid()) = owner_id);
revoke all on public.area_example_extras from anon;
revoke truncate, references, trigger on public.area_example_extras from authenticated;

-- An extra needs a main area and is never the main (a check constraint can't see across tables).
create function public.event_extra_areas_check() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_main uuid;
begin
  select life_area_id into v_main from public.events
  where id = new.event_id and owner_id = new.owner_id;
  if not found then
    return new; -- not the owner's event: the foreign key refuses it
  end if;
  if v_main is null or v_main = new.life_area_id then
    raise exception 'an extra area needs a main area and differs from it' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke execute on function public.event_extra_areas_check() from public, anon, authenticated;
create trigger event_extra_areas_check before insert or update on public.event_extra_areas
  for each row execute function public.event_extra_areas_check();

-- A new main drops the same extra; no main drops them all.
create function public.events_extras_follow_main() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  delete from public.event_extra_areas
  where event_id = new.id
    and (new.life_area_id is null or life_area_id = new.life_area_id);
  return null;
end;
$$;
revoke execute on function public.events_extras_follow_main() from public, anon, authenticated;
create trigger events_extras_follow_main after update of life_area_id on public.events
  for each row when (old.life_area_id is distinct from new.life_area_id)
  execute function public.events_extras_follow_main();

-- Replaces the extras of each listed event the caller owns; skips the event's main, and an event
-- without a main gets none.
create function public.set_event_extras(p_event_ids uuid[], p_area_ids uuid[])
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

  delete from public.event_extra_areas
  where owner_id = v_owner and event_id = any (p_event_ids);

  insert into public.event_extra_areas (owner_id, event_id, life_area_id)
  select v_owner, e.id, a.id
  from public.events e
  cross join (select distinct unnest(p_area_ids) as id) a
  where e.owner_id = v_owner and e.id = any (p_event_ids)
    and e.life_area_id is not null and a.id <> e.life_area_id;
end;
$$;
revoke execute on function public.set_event_extras(uuid[], uuid[]) from public, anon;
grant execute on function public.set_event_extras(uuid[], uuid[]) to authenticated;

-- The same for one area example of the caller's.
create function public.set_example_extras(p_title text, p_area_ids uuid[])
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

  delete from public.area_example_extras where owner_id = v_owner and title = p_title;

  insert into public.area_example_extras (owner_id, title, life_area_id)
  select v_owner, x.title, a.id
  from public.area_examples x
  cross join (select distinct unnest(p_area_ids) as id) a
  where x.owner_id = v_owner and x.title = p_title
    and x.life_area_id is not null and a.id <> x.life_area_id;
end;
$$;
revoke execute on function public.set_example_extras(text, uuid[]) from public, anon;
grant execute on function public.set_example_extras(text, uuid[]) to authenticated;

-- The data move: each existing "also" area becomes the first extra.
insert into public.event_extra_areas (owner_id, event_id, life_area_id)
select owner_id, id, also_life_area_id from public.events
where also_life_area_id is not null and life_area_id is not null
on conflict do nothing;

insert into public.area_example_extras (owner_id, title, life_area_id)
select owner_id, title, also_life_area_id from public.area_examples
where also_life_area_id is not null and life_area_id is not null
on conflict do nothing;
