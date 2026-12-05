---
name: orbit-release
description: Pre-deployment checklist and procedure for releasing Orbit to staging or production on Vercel and Supabase. Covers configuration and secrets, database migrations, test and build results, security checks, monitoring, post-deploy verification, and rollback readiness. Invoke explicitly when preparing, executing, or verifying a release. Not for day-to-day feature work or local development.
---

# orbit-release

## Purpose

Ship deliberately. Every release must be verifiable, observable, and reversible.

## When to use

- Promoting a build to staging or production.
- Applying migrations to a hosted Supabase project.
- After an incident, to confirm the recovery release.

## When not to use

- Local development or preview deploys used only for review.

## Procedure

1. **Define the release.**
   - Note the commit SHA, the changes since the last release, and whether it includes
     migrations or config changes.
   - Note the target environment: staging first, always.
2. **Gate on CI.**
   - All required GitHub Actions jobs are green on that exact SHA: typecheck, lint,
     format, unit and component tests, build, e2e, and dependency audit.
   - No skipped or "allowed to fail" checks.
3. **Check configuration.**
   - Every variable in `src/infrastructure/config/env-schema.ts` that the release needs
     is set in the target environment's Vercel settings.
   - Staging and production use separate Supabase projects and OAuth clients.
   - No secret uses a `NEXT_PUBLIC_` name.
4. **Prepare migrations.**
   - Review the SQL in `supabase/migrations`.
   - Confirm expand/contract compatibility with the currently deployed code.
   - Confirm a recent verified backup or PITR window exists before destructive steps.
   - Apply to staging first.
5. **Run a security spot-check.** Run `orbit-security-review` if the release touches
   auth, integrations, or data handling. `pnpm audit --prod` shows no unresolved high
   or critical findings.
6. **Deploy to staging.** Run the post-deploy checks in
   `references/release-checklist.md`.
7. **Promote to production.** Only after staging passes, and with explicit human
   approval. Apply migrations, then deploy the app, unless the expand/contract plan
   says otherwise.
8. **Verify production.** Run the same checks:
   - `GET /api/health` returns `{"status":"ok"}` and the expected short SHA.
   - Security headers are present.
   - Key routes load.
   - The error-monitoring dashboard shows no new error spike.
9. **Watch.** Monitor logs and errors for the agreed window (default 30 minutes).
10. **Roll back if needed.** Follow `docs/OPERATIONS.md`:
    - Vercel instant rollback for the app.
    - Forward-fix migrations for the schema.
    - Never edit applied migrations.

## Expected output

```
Release: <SHA> → <environment>
Includes: <features/fixes>, migrations: <files|none>, config changes: <list|none>
CI: <job → status> (link)
Pre-checks: <config ✓/✗, backup ✓/✗, audit ✓/✗>
Post-deploy: <health, headers, routes, errors → results>
Rollback plan: <app + DB steps>
Decision: <promoted | held | rolled back> — by <human>
```

## Verification

Every check in `references/release-checklist.md` is marked with its observed result. A
check that cannot run is reported as blocked, not passed.

## Boundaries & limitations

- An agent prepares and verifies a release. A human approves production promotion.
- Do not claim a deployment happened unless it was actually performed and observed.
- Do not apply migrations to production from an unreviewed branch.
