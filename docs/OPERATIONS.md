# Operations

Conventions for running Orbit in production. In M0 nothing is deployed. These conventions apply
from the first deployment (M1, staging first). Keep the infrastructure minimal: Vercel and
Supabase, plus Sentry once configured.

## Environments and configuration

| Environment | Hosting                            | Database                    | Branch / trigger                     |
| ----------- | ---------------------------------- | --------------------------- | ------------------------------------ |
| development | `pnpm dev`                         | Local Supabase (Docker)     | —                                    |
| staging     | Vercel Preview (`APP_ENV=staging`) | Staging Supabase project    | Pull requests / `main` preview       |
| production  | Vercel Production                  | Production Supabase project | Promotion of a verified `main` build |

- Configuration comes only from environment variables, validated by
  `src/infrastructure/config/env-schema.ts`. `.env.example` lists every variable.
- Vercel env vars are scoped per environment. Production secrets are never available to Preview
  deployments.

## Structured logging

- Use `logger()` from `src/infrastructure/logging/server-logger.ts` (server-only). It writes JSON
  lines with `time`, `level`, `event`, `service`, and `env`, plus any extra fields.
- `event` is a stable dot-separated name: `<area>.<action>[_<outcome>]`, for example
  `health.env_invalid`, `calendar.sync_completed`, `auth.callback_failed`.
- Fields carry **ids, counts, durations, and error codes**, never user content. `redact()`
  replaces values for credential-like and content-like keys automatically (title, notes,
  description, location, email, token, cookie, …). Do not rely on it to clean up free-form
  strings: do not interpolate user data into messages.
- Levels: `debug` (local only), `info` (state changes), `warn` (recoverable or degraded),
  `error` (needs attention).
- Set the level with `LOG_LEVEL` (default `info`).

## Error monitoring (planned, M1)

Sentry with `@sentry/nextjs`: `sendDefaultPii: false`; a `beforeSend` that reuses `redact()`; no
session replay; source maps uploaded at build time with a CI token scoped to the project; separate
DSN per environment. Until then, errors reach Vercel function logs only.

## Health check

`GET /api/health`:

- Rendered at request time (`await connection()`), with `Cache-Control: no-store`.
- `200 {"status":"ok","environment":"<APP_ENV>","version":"<7-char sha|local>"}`.
- `503 {"status":"error"}` if environment validation fails (details go to logs only, as
  `health.env_invalid`).
- It is a **liveness** check only. A readiness check (database connectivity) arrives with M1,
  either as a separate endpoint or a `?deep=1` variant restricted to monitors.

## Deployment verification

After each production deployment:

1. `curl -fsS https://<host>/api/health` returns `200` and the expected `version` sha.
2. Smoke-check `/` and one authenticated route (from M1) in a browser.
3. Confirm the security headers (`curl -sI`), especially `Content-Security-Policy`.
4. Watch Sentry and Vercel logs for 15 minutes for new error classes.

The `orbit-release` skill contains the full pre-deployment checklist.

## Database migrations

- Files live in `supabase/migrations/` with the Supabase CLI timestamp naming
  (`YYYYMMDDHHMMSS_description.sql`). They run forward only.
- Every migration is tested locally with `supabase db reset` (all migrations from zero) and by the
  RLS integration tests.
- **Expand → migrate → contract** for breaking changes. Never drop or rename a column in the same
  release that stops using it.
- Each migration PR documents its rollback approach: a reverse migration, or why one is unsafe
  (data loss) and what the restore plan is instead.
- Apply to staging first, verify, then production. Run production migrations _before_ deploying
  code that needs them, which requires backward-compatible migrations.

## Backups and restore

- Backups are provided by Supabase. Daily backups and the retention window **depend on the plan**.
  Point-in-time recovery (PITR) is a paid add-on and **not assumed**. Record the plan's actual
  guarantees here when the production project is created.
- For extra safety on lower tiers, schedule a periodic `pg_dump` of the production database to
  encrypted storage owned by the operator.
- **Restore testing:** restore the latest backup into a scratch project at least once a quarter.
  Run the integration suite's read checks against it and record the date and the result here.
- A restore may resurrect data deleted after the backup was taken. Re-apply account deletions
  recorded since then.

| Restore test date | Backup used | Result | Notes |
| ----------------- | ----------- | ------ | ----- |
| _none yet_        |             |        |       |

## Incident response

1. **Detect.** Sentry alert, health-check failure, or a user report.
2. **Triage.** Severity: SEV1 = data exposure or total outage; SEV2 = major feature broken; SEV3 =
   minor.
3. **Contain.** Roll back the deployment (below), disable the affected feature, or rotate
   compromised secrets. For suspected data exposure: revoke sessions and tokens, preserve logs.
4. **Fix and verify** through the normal PR process. For SEV1, use the expedited path with
   post-hoc review.
5. **Write a postmortem** in `docs/incidents/YYYY-MM-DD-<slug>.md`: timeline, impact, root cause,
   follow-ups. Notify affected users of any personal-data exposure.

## Rollback

- **Application:** Vercel "Instant Rollback" to the previous production deployment, then confirm
  the health check and its `version`.
- **Database:** prefer a forward fix. Apply a reverse migration only if it is documented as
  data-safe. Otherwise restore (above) as a last resort.
- Because migrations are backward compatible (expand/contract), rolling back the application
  alone is always safe.
