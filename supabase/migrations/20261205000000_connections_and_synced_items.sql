-- Stage 2: provider connections, their calendar sources, and synced/own events and tasks.
-- Rollback: drop table public.tasks, public.events, public.calendar_sources,
-- public.connection_secrets, public.connections; then re-grant update on public.profiles and
-- public.life_areas to authenticated. Loses all synced data (re-syncable) and stored tokens.

-- Same-owner composite foreign keys need a unique (owner_id, id) on Stage 1's table too.
alter table public.life_areas add constraint life_areas_owner_id_id_key unique (owner_id, id);

create table public.connections (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  provider text not null check (provider in ('google', 'canvas')),
  status text not null default 'active' check (status in ('active', 'needs_reauth', 'error')),
  account_label text,
  last_synced_at timestamptz,
  last_error_code text,
  sync_started_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, provider),
  unique (owner_id, id) -- target of same-owner composite foreign keys
);

-- Tokens and feed URLs, encrypted by the app. No policies: only the service role touches it.
create table public.connection_secrets (
  connection_id uuid primary key,
  owner_id uuid not null references auth.users (id) on delete cascade,
  ciphertext bytea not null,
  iv bytea not null,
  auth_tag bytea not null,
  key_version smallint not null,
  updated_at timestamptz not null default now(),
  foreign key (owner_id, connection_id) references public.connections (owner_id, id) on delete cascade
);
create index connection_secrets_owner on public.connection_secrets (owner_id);

create table public.calendar_sources (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  connection_id uuid not null,
  external_id text not null,
  name text not null,
  color text,
  time_zone text, -- the Google calendar's IANA zone; null for Canvas
  included boolean not null default false,
  default_life_area_id uuid,
  sync_token text,
  etag text, -- Canvas feed ETag
  last_synced_at timestamptz,
  window_pulled_at timestamptz, -- last full Google window pull; weekly re-pulls roll the window
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (connection_id, external_id),
  unique (owner_id, id),
  foreign key (owner_id, connection_id) references public.connections (owner_id, id) on delete cascade,
  foreign key (owner_id, default_life_area_id) references public.life_areas (owner_id, id)
    on delete set null (default_life_area_id)
);

create table public.events (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  source text not null check (source in ('orbit', 'google', 'canvas')),
  calendar_source_id uuid,
  external_id text,
  ical_uid text,
  etag text,
  start_at timestamptz,
  end_at timestamptz,
  time_zone text,
  start_date date,
  end_date date,
  title text not null check (char_length(title) between 1 and 500),
  notes text,
  location text,
  busy boolean not null default true,
  cancelled boolean not null default false,
  life_area_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Exactly one timing shape: an instant range with a zone, or an all-day date range.
  constraint events_one_timing_shape check (
    (start_at is not null and end_at is not null and time_zone is not null
      and start_date is null and end_date is null and end_at > start_at)
    or
    (start_date is not null and end_date is not null
      and start_at is null and end_at is null and time_zone is null and end_date > start_date)
  ),
  constraint events_source_consistent check (
    (source = 'orbit' and calendar_source_id is null and external_id is null)
    or (source <> 'orbit' and calendar_source_id is not null and external_id is not null)
  ),
  unique (owner_id, calendar_source_id, external_id),
  foreign key (owner_id, calendar_source_id) references public.calendar_sources (owner_id, id)
    on delete cascade,
  foreign key (owner_id, life_area_id) references public.life_areas (owner_id, id)
    on delete set null (life_area_id)
);
create index events_owner_start_at on public.events (owner_id, start_at);
create index events_owner_start_date on public.events (owner_id, start_date);
create index events_calendar_source on public.events (calendar_source_id);

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 500),
  due_at timestamptz,
  due_date date,
  due_time_zone text,
  status text not null default 'todo'
    check (status in ('todo', 'in_progress', 'blocked', 'done', 'cancelled')),
  completed_at timestamptz,
  source text not null check (source in ('orbit', 'canvas')),
  calendar_source_id uuid,
  external_id text,
  life_area_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Due is nothing, an instant, or a local date in a zone; never a mix.
  constraint tasks_one_due_shape check (
    (due_at is null and due_date is null and due_time_zone is null)
    or (due_at is not null and due_date is null and due_time_zone is null)
    or (due_at is null and due_date is not null and due_time_zone is not null)
  ),
  constraint tasks_source_consistent check (
    (source = 'orbit' and calendar_source_id is null and external_id is null)
    or (source <> 'orbit' and calendar_source_id is not null and external_id is not null)
  ),
  unique (owner_id, calendar_source_id, external_id),
  foreign key (owner_id, calendar_source_id) references public.calendar_sources (owner_id, id)
    on delete cascade,
  foreign key (owner_id, life_area_id) references public.life_areas (owner_id, id)
    on delete set null (life_area_id)
);
create index tasks_calendar_source on public.tasks (calendar_source_id);

-- Foreign-key lookups for cascades and per-owner reads.
create index calendar_sources_connection on public.calendar_sources (connection_id);
create index calendar_sources_owner on public.calendar_sources (owner_id);
create index events_life_area on public.events (life_area_id);
create index tasks_life_area on public.tasks (life_area_id);

create trigger connections_set_updated_at before update on public.connections
  for each row execute function public.set_updated_at();
create trigger connection_secrets_set_updated_at before update on public.connection_secrets
  for each row execute function public.set_updated_at();
create trigger calendar_sources_set_updated_at before update on public.calendar_sources
  for each row execute function public.set_updated_at();
create trigger events_set_updated_at before update on public.events
  for each row execute function public.set_updated_at();
create trigger tasks_set_updated_at before update on public.tasks
  for each row execute function public.set_updated_at();

alter table public.connection_secrets enable row level security;

alter table public.connections enable row level security;
create policy "owners read" on public.connections for select to authenticated
  using ((select auth.uid()) = owner_id);
create policy "owners insert" on public.connections for insert to authenticated
  with check ((select auth.uid()) = owner_id);
create policy "owners update" on public.connections for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy "owners delete" on public.connections for delete to authenticated
  using ((select auth.uid()) = owner_id);

alter table public.calendar_sources enable row level security;
create policy "owners read" on public.calendar_sources for select to authenticated
  using ((select auth.uid()) = owner_id);
create policy "owners insert" on public.calendar_sources for insert to authenticated
  with check ((select auth.uid()) = owner_id);
create policy "owners update" on public.calendar_sources for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy "owners delete" on public.calendar_sources for delete to authenticated
  using ((select auth.uid()) = owner_id);

alter table public.events enable row level security;
create policy "owners read" on public.events for select to authenticated
  using ((select auth.uid()) = owner_id);
create policy "owners insert" on public.events for insert to authenticated
  with check ((select auth.uid()) = owner_id);
create policy "owners update" on public.events for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy "owners delete" on public.events for delete to authenticated
  using ((select auth.uid()) = owner_id);

alter table public.tasks enable row level security;
create policy "owners read" on public.tasks for select to authenticated
  using ((select auth.uid()) = owner_id);
create policy "owners insert" on public.tasks for insert to authenticated
  with check ((select auth.uid()) = owner_id);
create policy "owners update" on public.tasks for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy "owners delete" on public.tasks for delete to authenticated
  using ((select auth.uid()) = owner_id);

-- Least privilege, as in Stage 1.
revoke all on public.connections, public.calendar_sources, public.events, public.tasks from anon;
revoke truncate, references, trigger
  on public.connections, public.calendar_sources, public.events, public.tasks from authenticated;
revoke all on public.connection_secrets from anon, authenticated;

-- Stage 1 carry-over: a column revoke doesn't narrow a table grant, so drop the table-wide
-- update and grant back only the columns the repositories write (never id, owner_id, created_at).
revoke update on public.profiles, public.life_areas from authenticated;
grant update (display_name, time_zone, week_starts_on, time_format, onboarding_status, ai_enabled)
  on public.profiles to authenticated;
grant update (name, kind, color, description, weight, sort_order, archived_at)
  on public.life_areas to authenticated;
