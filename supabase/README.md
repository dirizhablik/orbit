# supabase

Database schema and local Supabase configuration.

**`migrations/` is intentionally empty.** No tables exist yet. `supabase init` (which creates
`config.toml`) and the first migration (`profiles`, `life_areas`) happen in milestone M1. See
[docs/ROADMAP.md](../docs/ROADMAP.md) and the target schema in
[docs/DATA_MODEL.md](../docs/DATA_MODEL.md#planned-postgres-mapping--not-yet-migrated).

## Conventions

- **File names:** Supabase CLI timestamps, `YYYYMMDDHHMMSS_short_description.sql`, created with
  `supabase migration new <name>`. Migrations run forward only. Never edit one that has been
  applied to staging or production; write a new one.
- **RLS in the same migration** as `create table`: `enable row level security` plus explicit
  owner policies for `authenticated`. A table without RLS must not merge.
- **Constraints in the database:** `not null`, checks, and foreign keys mirror the domain
  invariants. The app validates too, but the database is the last line of defense.
- **Rollback notes:** each migration's PR (and a header comment in the file) describes how to
  reverse it, or why reversal would lose data and what the restore plan is instead.
- **Verify locally** with `supabase db reset`, then run the integration tests.
- Follow the `orbit-db-migration` skill for the full checklist.
