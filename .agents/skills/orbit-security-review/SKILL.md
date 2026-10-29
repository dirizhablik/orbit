---
name: orbit-security-review
description: Threat-model and security-review Orbit changes that touch authentication, sessions, authorization, route handlers, server actions, OAuth and Google Calendar integration, secrets, environment config, logging, file uploads, or sensitive personal data. Use before merging such changes or when asked for a security review or audit. Not for general code style or test-gap review (use orbit-test-review), and not a substitute for an external penetration test.
---

# orbit-security-review

## Purpose

Find security and privacy defects before they ship, and keep `docs/THREAT_MODEL.md`
current. Orbit stores schedules, goals, relationships, and documents, which are
sensitive by default.

## When to use

- Any diff touching auth or sessions, `src/modules/shared/application/authorization.ts`,
  route handlers in `src/app/**/route.ts`, server actions, `src/infrastructure/**`,
  `next.config.ts` headers, `.env.example`, or `src/infrastructure/config/env-schema.ts`.
- New external integrations, OAuth flows, webhooks, file handling, or data
  export and deletion.
- New tables or policies. Use together with `orbit-db-migration`.

## When not to use

- Pure styling or copy changes with no data flow.
- When asked to certify compliance. Orbit does not claim certifications.

## Procedure

1. **Map the change.** List entry points, data stores, external services, and the
   trust boundaries crossed: browser to server, server to Postgres, server to Google.
   Note what is user-controlled.
2. **Identify assets.** Note which sensitive data is read, written, logged, or
   transmitted: content, tokens, identifiers, and the provider account label.
3. **Walk the checklist** in `references/checklist.md`. Mark each section pass, fail,
   or not applicable, with evidence (file:line).
4. **Check authorization paths.**
   - Every read and write resolves an `Actor` from the verified session, never from
     client input.
   - Every read and write calls `requireOwned` / `canAccess`.
   - Every read and write is backed by RLS.
   - A non-owned record returns `not_found`.
5. **Check input and output.**
   - Zod validation at every server boundary.
   - No raw SQL string building.
   - No `dangerouslySetInnerHTML` with user data.
   - Errors reveal no internals.
6. **Check secrets and config.**
   - No secret under `NEXT_PUBLIC_*`.
   - Service and secret keys and refresh tokens are used only in `"server-only"`
     modules.
   - `.env.example` holds fake values.
7. **Check logging and telemetry.**
   - Use `createLogger` / `logger()`.
   - No content fields in events.
   - Sentry scrubbing, if configured.
8. **Check abuse and failure.**
   - Rate limits on expensive or auth endpoints.
   - Idempotency keys or upserts for retries.
   - Timeouts and backoff for provider calls.
9. **Confirm tests exist.** Each mitigation needs a negative test. Required ones:
   cross-user access denied, unauthenticated access rejected, invalid input refused,
   and token never serialized to the client.
10. **Update the threat model.** Add or adjust entries in `docs/THREAT_MODEL.md`.
11. **Fix or escalate.** Fix in-scope findings. Record the rest with severity and an
    owner.

## Expected output

```
Scope: <files/flows reviewed>
Trust boundaries: <list>
Findings:
  [CRITICAL|HIGH|MEDIUM|LOW] <title> — <file:line> — <impact> — <fix> — <status: fixed|open>
Checklist: <section: pass/fail/n.a.>
Tests: <negative tests present/added>
Threat model: <entries added/updated>
Residual risk: <what remains and why>
```

## Verification

- `pnpm check` passes.
- New negative tests fail when the control is removed. Confirm this locally where
  practical.
- `pnpm audit --prod` has no new high or critical findings.

## Boundaries & limitations

- This is a structured review, not proof of security. State any residual risk.
- Do not test against production data or real third-party accounts.
- Do not add MCP servers or third-party scanners without review.
