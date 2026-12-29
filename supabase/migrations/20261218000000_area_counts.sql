-- Stage 7a: an area can be switched off from "Count toward my day" (its events still show and keep
-- their time, but don't fill the day or Me). Existing RLS on life_areas covers the column.
-- Rollback: revoke update (counts) on public.life_areas from authenticated;
--   alter table public.life_areas drop column counts;

alter table public.life_areas add column counts boolean not null default true;

-- Updates are granted per column (20261205000000), so the owner needs this one too.
grant update (counts) on public.life_areas to authenticated;
