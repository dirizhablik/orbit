# Testing Strategy

Tests guard behavior and the security invariants. Cover the riskiest logic (time, authorization,
planning) most heavily. No test may require production credentials or network access to Supabase
or Google.

## Layout

| Suite       | Location             | Runner                         | Environment                | Scope                                                                                                                                     |
| ----------- | -------------------- | ------------------------------ | -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Unit        | `tests/unit/**`      | Vitest                         | `node`                     | Domain logic, use cases with fakes, infrastructure helpers, route handlers and server actions                                             |
| Component   | `tests/component/**` | Vitest + React Testing Library | `jsdom`                    | Client components: tab navigation, account menu, empty state; accessibility and interactions                                              |
| Integration | `tests/integration/` | Vitest                         | Local Supabase (Docker)    | Repositories, RLS policies, account export and deletion against a real database                                                           |
| End-to-end  | `tests/e2e/**`       | Playwright                     | `next build && next start` | Sign-in via Mailpit, auth flows, routing, accessibility, security headers, export auth, health check, repeating events, the repeat editor |

Playwright runs two projects: **Desktop Chrome** and **Pixel 7** (mobile Chromium, with touch). Only
Chromium is installed in CI, to keep it fast. Calendar drags (`drag.spec.ts`) use the mouse on
desktop and CDP touch events (`Input.dispatchTouchEvent`) on Pixel 7 for the hold and the swipe;
the emulator isn't a phone, so a stage that changes touch gestures is also checked on a real iPhone.
Repeating events (`repeats.spec.ts`) drag and delete with each scope in the "This event / This and
following events / All events" dialog; Cancel must slide the block back and send nothing. The repeat
editor (`repeat-editor.spec.ts`) makes a one-off weekly from the card, sets a Custom… rule (every 2
weeks on Monday and Wednesday), stops a series with "Does not repeat" and changes a series to daily
with All events, then reloads the weeks that should and shouldn't have it. Custom… must open on Enter,
not when the arrow keys step onto it (desktop only; macOS's closed select ignores arrows, so there the
test types a letter instead). Shared helpers (sign-in in New York, seeding with the service role,
drags) live in `tests/e2e/helpers/calendar.ts`.

## Commands

| Command                 | What it does                                           |
| ----------------------- | ------------------------------------------------------ |
| `pnpm test`             | Unit + component tests, once                           |
| `pnpm test:watch`       | Watch mode                                             |
| `pnpm test:coverage`    | With V8 coverage (`coverage/`)                         |
| `pnpm test:e2e:install` | Install Playwright Chromium and system dependencies    |
| `pnpm test:integration` | Integration suite (needs `pnpm db:start`)              |
| `pnpm test:e2e`         | Build-and-start the app, then run Playwright           |
| `pnpm typecheck`        | `next typegen && tsc --noEmit` (includes typed routes) |
| `pnpm check`            | typecheck, lint, format check, and tests               |

## What to test

- **Domain:** every invariant encoded in a schema refinement, every state-machine transition
  (allowed _and_ forbidden), and every pure calculation.
- **Time and calendar edge cases (required):** DST spring-forward and fall-back days; zones with
  skipped midnight; all-day exclusive ends; events spanning midnight or multiple days; zero-length
  and touching intervals; invalid zones; leap days; date-only deadlines in different zones.
- **Authorization (required):** for every use case that loads a record, a test where a different
  user requests it gets `not_found`, and an unauthenticated call gets `unauthenticated`.
- **Security regressions:** env secret guard, log redaction, headers present, error responses
  without details.
- **Components:** behavior and accessibility (`getByRole`, `aria-current`, accessible names), not
  markup snapshots.
- **E2E:** each primary route renders, navigation works on desktop and mobile, `/api/health`
  returns `200` with `Cache-Control: no-store`, and the security headers are set.

## Integration tests

- Run against `supabase start` (local Docker) with migrations applied from scratch.
- Create two users. For each table, assert that user B cannot select, insert, update, or delete
  user A's rows, and that `anon` cannot access anything.
- Assert that cross-owner foreign-key references are rejected.
- These tests are a separate CI job with the Supabase CLI. They need Docker but no external
  secrets.

## Conventions

- Test names state the behavior: `"rejects a life area name that is already in use"`.
- No real clock in domain tests: pass `now` explicitly. Use fixed instants.
- No network in unit or component tests.
- Fix flaky tests or quarantine them with an issue link. Playwright retries once in CI, but
  `failOnFlakyTests` fails the run when a test only passes on retry.
- Coverage is a signal, not a target. Thresholds are enforced only where coverage is cheap and
  meaningful: `src/modules/**/domain/**` and the env/logger/redaction modules (90% lines and
  functions, 85% branches; see `vitest.config.mts`). `pnpm test:coverage` fails below them.

## CI

`.github/workflows/ci.yml` runs on pushes to `main` and on pull requests. No job needs secrets.

| Job                 | Steps                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------------ |
| `verify`            | `pnpm install --frozen-lockfile` → typecheck → lint → format:check → test:coverage → build |
| `e2e`               | Install Chromium → `pnpm test:e2e`; uploads the Playwright report on failure               |
| `audit`             | `pnpm audit --prod --audit-level=high`                                                     |
| `dependency-review` | Pull requests only; blocks newly introduced vulnerable dependencies                        |

`codeql.yml` runs CodeQL static analysis. `dependabot.yml` keeps npm packages and Actions current.
Every check is blocking: none is configured with `continue-on-error`.
