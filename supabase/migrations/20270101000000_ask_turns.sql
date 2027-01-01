-- Stage 7d: the one saved Ask Orbit chat: each row is a question and Orbit's answer (as JSON).
-- Rollback: drop table public.ask_turns;  (loses all of its rows)

create table public.ask_turns (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  question text not null check (char_length(question) between 1 and 500),
  answer jsonb not null,
  created_at timestamptz not null default now()
);

create index ask_turns_owner_created on public.ask_turns (owner_id, created_at desc);

alter table public.ask_turns enable row level security;

create policy "owners read" on public.ask_turns for select to authenticated
  using ((select auth.uid()) = owner_id);
create policy "owners insert" on public.ask_turns for insert to authenticated
  with check ((select auth.uid()) = owner_id);
create policy "owners update" on public.ask_turns for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy "owners delete" on public.ask_turns for delete to authenticated
  using ((select auth.uid()) = owner_id);

-- Least privilege, as in 20261212000000: RLS filters rows, grants limit operations.
revoke all on public.ask_turns from anon;
revoke truncate, references, trigger on public.ask_turns from authenticated;
