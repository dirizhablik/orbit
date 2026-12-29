-- Stage 7a: a night's sleep the student changed (bed and wake, wall-clock minutes, 15-minute step).
-- `night` is the date the night starts on; `bed` under 720 means after midnight.
-- Rollback: drop table public.sleep_overrides;  (loses all of its rows)

create table public.sleep_overrides (
  owner_id uuid not null references auth.users (id) on delete cascade,
  night date not null,
  bed_minute int not null check (bed_minute between 0 and 1439 and bed_minute % 15 = 0),
  wake_minute int not null check (wake_minute between 0 and 1439 and wake_minute % 15 = 0),
  primary key (owner_id, night)
);

alter table public.sleep_overrides enable row level security;

create policy "owners read" on public.sleep_overrides for select to authenticated
  using ((select auth.uid()) = owner_id);
create policy "owners insert" on public.sleep_overrides for insert to authenticated
  with check ((select auth.uid()) = owner_id);
create policy "owners update" on public.sleep_overrides for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy "owners delete" on public.sleep_overrides for delete to authenticated
  using ((select auth.uid()) = owner_id);

-- Least privilege, as in 20261212000000: RLS filters rows, grants limit operations.
revoke all on public.sleep_overrides from anon;
revoke truncate, references, trigger on public.sleep_overrides from authenticated;
