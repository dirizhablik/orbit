-- Stage 5: remember that a place was looked up, so a failed or rejected lookup is not retried.
-- Rollback: alter table public.places drop column geocoded_at;
alter table public.places add column geocoded_at timestamptz;
