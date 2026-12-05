# Security

Orbit stores sensitive personal information: schedules, goals, relationships, and documents.
Security and privacy are architectural requirements. The detailed analysis is in
[THREAT_MODEL.md](./THREAT_MODEL.md).

> Orbit makes **no compliance claims** (SOC 2, GDPR certification, HIPAA, …) and does not
> guarantee security. This document describes intended controls and their current status.

## Reporting a vulnerability

Do not open a public issue. Use GitHub's **private vulnerability reporting** (Security → Report a
vulnerability) on this repository, or contact the maintainer directly. Include reproduction steps
and impact. Expect an acknowledgement within 7 days.

## Principles

1. **Deny by default.** Authorization is server-side, per object, and backed by Postgres RLS.
2. **Two independent controls** for cross-user access: application `requireOwned()` and RLS.
3. **Least privilege.** The browser holds only the publishable key and its own session. The secret
   key is server-only and used by enumerated paths.
4. **Validate at boundaries.** Zod parses all external input: requests, provider payloads, env.
5. **Minimize sensitive data in transit and at rest.** Logs carry ids and metadata, never content.
6. **No secret in the browser.** That covers `NEXT_PUBLIC_*` variables, `localStorage`, and URLs.
7. **Fail closed.** Invalid configuration returns errors (the health check returns `503`), not
   insecure defaults.

## Implemented in M0

- Security headers on all routes (`next.config.ts`): CSP baseline, `X-Content-Type-Options`,
  `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, COOP, HSTS (production
  builds; deliberately without `includeSubDomains` until the domain layout is settled), and
  `poweredByHeader: false`.
- Env validation (`src/infrastructure/config/env-schema.ts`) refuses secret-looking
  `NEXT_PUBLIC_*` names and values, runs at **build time** from `next.config.ts`, and reports
  variable names without their values. `APP_ENV` fails closed in production.
- `server-only` guards on server env and logger modules.
- Log redaction (`src/infrastructure/logging/redact.ts`). Keys are split into words
  and redacted when any word is credential-, content-, or identity-like (so `refreshToken` and
  `accountLabel` are hidden but `authorId` is not). String values are also scrubbed of known
  secret formats (bearer tokens, JWTs, `sb_secret_`, Google access tokens, PEM keys). Only
  `DomainError` messages are kept, because other errors (database, provider) can echo user values.
  OAuth `code`/`state` parameters must never be logged.
- Object-level authorization helpers (`src/modules/shared/application/authorization.ts`).
- The token-free `CalendarConnection` schema and the read-only Google scope list.
- Supply-chain controls ([ADR 0006](./adr/0006-dependency-and-supply-chain-policy.md)).
- `robots: noindex`.

## Secret management

- Real values live only in Vercel environment variables (scoped per environment) and in local
  `.env.local` files, which git ignores. `.env.example` documents names only.
- Never prefix a secret with `NEXT_PUBLIC_`. The env validator and the `orbit-security-review`
  skill check for this.
- Rotate any secret that has been logged, committed, or shared, then audit its use.
- Separate Supabase projects (and Google OAuth clients) per environment. Never share keys across
  environments.

## Environments

`APP_ENV` selects behavior independently of `NODE_ENV`:

| `APP_ENV`     | Where                          | Data                             |
| ------------- | ------------------------------ | -------------------------------- |
| `development` | Local machine, local Supabase  | Synthetic only                   |
| `test`        | CI, automated tests            | Synthetic, ephemeral             |
| `staging`     | Vercel preview/staging project | Synthetic; never production data |
| `production`  | Vercel production              | Real user data                   |

## Data handling expectations

| Topic     | Expectation (implemented from M1)                                                                                                                                                                            |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Export    | The user can download all of their data as JSON from Settings → Data & privacy.                                                                                                                              |
| Deletion  | Account deletion removes the auth user. `on delete cascade` removes all owned rows and stored files. Google tokens are revoked with the provider.                                                            |
| Retention | Live data is kept until the user deletes it. Deleted data persists only in provider backups until they age out; the window depends on the Supabase plan and will be documented.                              |
| Recovery  | Restores come from Supabase backups. See [OPERATIONS.md](./OPERATIONS.md#backups-and-restore). A restore may resurrect data that was deleted after the backup; the deletion log must be replayed afterwards. |
| Logs      | Application logs exclude user content. Retention follows the Vercel/Sentry plan defaults.                                                                                                                    |

## Security testing

Security regression tests are part of the normal suite (see [TESTING.md](./TESTING.md)):
cross-user access denial, the env secret guard, log redaction, and security headers (e2e). From
M1, RLS negative tests run against a local Supabase.
