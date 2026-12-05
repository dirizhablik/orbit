-- profiles and life_areas: the template every later user-owned table copies.
-- Rollback: drop table public.life_areas, public.profiles; drop trigger on_auth_user_created
-- on auth.users; drop functions public.handle_new_user, public.set_updated_at. Loses all
-- profile and area rows, so restore from backup instead if this ever ran in production.

create function public.set_updated_at() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 100),
  time_zone text not null default 'UTC',
  week_starts_on text not null default 'monday' check (week_starts_on in ('monday', 'sunday')),
  time_format text not null default '12h' check (time_format in ('12h', '24h')),
  onboarding_status text not null default 'not_started'
    check (onboarding_status in ('not_started', 'in_progress', 'completed')),
  ai_enabled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.life_areas (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 200),
  kind text not null check (kind in (
    'academics', 'career', 'fitness', 'relationships', 'clubs',
    'hobbies', 'projects', 'wellbeing', 'custom'
  )),
  color text not null check (color ~ '^#[0-9a-fA-F]{6}$'),
  description text check (char_length(description) <= 10000),
  weight int not null check (weight between 0 and 10),
  sort_order int not null check (sort_order >= 0),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index life_areas_owner_name_active
  on public.life_areas (owner_id, lower(name)) where archived_at is null;
create index life_areas_owner_sort on public.life_areas (owner_id, sort_order);

create trigger profiles_set_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();
create trigger life_areas_set_updated_at before update on public.life_areas
  for each row execute function public.set_updated_at();

create function public.handle_new_user() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    left(coalesce(nullif(new.raw_user_meta_data->>'full_name', ''), split_part(new.email, '@', 1)), 100)
  );
  return new;
end;
$$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

alter table public.profiles enable row level security;
create policy "owners read" on public.profiles for select to authenticated
  using ((select auth.uid()) = id);
create policy "owners update" on public.profiles for update to authenticated
  using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

alter table public.life_areas enable row level security;
create policy "owners read" on public.life_areas for select to authenticated
  using ((select auth.uid()) = owner_id);
create policy "owners insert" on public.life_areas for insert to authenticated
  with check ((select auth.uid()) = owner_id);
create policy "owners update" on public.life_areas for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy "owners delete" on public.life_areas for delete to authenticated
  using ((select auth.uid()) = owner_id);

-- Least privilege: RLS filters rows, grants limit operations. Supabase grants ALL by default.
revoke all on public.profiles, public.life_areas from anon;
revoke truncate, references, trigger on public.profiles, public.life_areas from authenticated;
revoke insert, delete on public.profiles from authenticated;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.set_updated_at() from public, anon, authenticated;
