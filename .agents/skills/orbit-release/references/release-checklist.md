# Release checklist

## Before deploy

- [ ] Release SHA identified. CI is green on that SHA, with no skipped jobs.
- [ ] Changelog or PR list reviewed. No unfinished feature is exposed without a guard.
- [ ] Environment variables set for the target. They are validated by
      `env-schema.ts` at startup (the health check returns 503 if they are invalid).
- [ ] Secrets rotated if any exposure is suspected. No `NEXT_PUBLIC_*` secrets.
- [ ] Migrations reviewed and compatible with the running code (expand/contract).
- [ ] Backup or PITR confirmed for production. The restore procedure in
      `docs/OPERATIONS.md` was tested within the agreed interval.
- [ ] `pnpm audit --prod` shows no unresolved high or critical findings. Dependabot PRs
      have been triaged.
- [ ] Rollback steps written for both the app and the database.

## Deploy

- [ ] Staging first: migrations, then app.
- [ ] Staging verified (see below).
- [ ] Explicit human approval for production.
- [ ] Production: migrations, then app.

## After deploy (staging and production)

- [ ] `curl -fsS https://<host>/api/health` returns `status: ok`, the correct
      `environment`, and the expected `version` (short SHA).
- [ ] `curl -sI https://<host>/` shows the `Content-Security-Policy`,
      `Strict-Transport-Security`, `X-Content-Type-Options`, `X-Frame-Options`,
      `Referrer-Policy`, and `Permissions-Policy` headers.
- [ ] Dashboard, Calendar, Tasks, Life areas, Planner, and Settings load at desktop and
      mobile width.
- [ ] Auth flow (once implemented): sign in, sign out, and protected route redirect.
- [ ] Error monitoring shows no new issues. Logs show no `*.env_invalid` or error spike.
- [ ] Monitoring window completed (default 30 minutes).

## Rollback triggers

- Health check failing, an elevated error rate, data-integrity concerns, or a security
  regression. Roll back first, investigate second.
