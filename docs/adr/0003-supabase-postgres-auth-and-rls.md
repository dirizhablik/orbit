# 0003. Supabase Postgres, Auth, and row-level security

- **Status:** Proposed (accepted for implementation in M1)
- **Date:** 2026-10-29

## Context

Orbit needs relational data with strong integrity (deadlines, events, time blocks, cross
references), authentication, and file storage, all with low operational overhead for a small
team. The data is personal and sensitive, so cross-user isolation is the primary security
property.

## Decision

- **PostgreSQL on Supabase** is the system of record. Schema changes go only through versioned
  migrations in `supabase/migrations/`.
- **Supabase Auth** with `@supabase/ssr`: sessions in HttpOnly cookies, refreshed in Next.js
  `proxy`. Sign-in uses magic link or OAuth (no passwords stored by Orbit).
- **Keys:** the browser receives only the URL and **publishable key**
  (`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`). The **secret key** (`SUPABASE_SECRET_KEY`) is
  server-only, held in a `server-only` module, and used only by enumerated paths (account
  deletion, OAuth token store).
- **Deny-by-default RLS:** every user table enables RLS in the migration that creates it, with
  policies limited to `authenticated` and `owner_id = (select auth.uid())` for both `using` and
  `with check`. There are no `anon` policies. `owner_id` references `auth.users(id) on delete
cascade`.
- **Defense in depth:** application use cases also enforce ownership with `requireOwned()` /
  `canAccess()` (`src/modules/shared/application/authorization.ts`), and repository ports are
  `ownerId`-scoped. Each control is tested independently.
- A non-owned record is reported as `not_found`, never `forbidden`.

## Alternatives considered

- **Self-hosted Postgres + Auth.js:** more control, but more operational load (backups, patching).
- **Firebase / document store:** weaker relational integrity for scheduling data.
- **App-level authorization only:** a single missed check exposes data. RLS closes that gap.
- **RLS only:** elevated-key code paths would bypass it silently.

## Consequences

- Every new table must ship with RLS, policies, and negative tests (`orbit-db-migration` skill).
- Integration tests need a local Supabase (Docker).
- Tied to Supabase-specific features (`auth.uid()`, Auth). The domain layer stays independent, so
  migrating away would touch infrastructure only.
