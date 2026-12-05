<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Orbit — agent instructions

Orbit ("Your Life, In Motion") is a personal life-planning platform: tasks, events,
goals, routines, and life areas, plus a deterministic planner that suggests changes the
student accepts and handles the basics on autopilot. Treat it as a long-lived production product.

Roles: Claude builds v1 stage by stage, with tests, per
`docs/superpowers/specs/2026-12-04-orbit-v1-design.md`. Each stage is on its own branch, merged to
`main` after the developer approves, followed by a walkthrough. After v1 the developer writes new
features and Claude specs and reviews them.

This file holds durable rules. Detail lives in `docs/`. Read the relevant doc before
changing an area:

| Topic                               | Doc                    |
| ----------------------------------- | ---------------------- |
| Product scope and principles        | `docs/PRD.md`          |
| Layers, modules, request flow       | `docs/ARCHITECTURE.md` |
| Entities, time semantics, ownership | `docs/DATA_MODEL.md`   |
| Security controls and policies      | `docs/SECURITY.md`     |
| Threats and mitigations             | `docs/THREAT_MODEL.md` |
| Test strategy and commands          | `docs/TESTING.md`      |
| Logging, deploys, backups, rollback | `docs/OPERATIONS.md`   |
| Milestones                          | `docs/ROADMAP.md`      |
| Decisions                           | `docs/adr/`            |

## Product principles

1. **Whole-life awareness**: every life area is first-class, not only work or school.
2. **User agency**: Orbit places and moves the basics (meals, leave times, wind-down) automatically,
   visibly and undoably; bigger things are suggestions the student accepts.
3. **Balanced progress**: planning respects the user's priorities and protected time.
4. **Low-friction capture**: quick input, then structured review before saving.
5. **Transparency**: recommendations carry reasons and expose uncertainty.
6. **Privacy**: schedules, goals, and relationships are sensitive data.
7. **Realistic planning**: free time does not have to become productive time.
8. **Extensibility**: AI and integrations plug in later without a rewrite.

Orbit is built for university students first. Keep domain names general (life area, task,
event) so it can grow beyond them.

## Architecture boundaries

The app is a modular monolith on Next.js App Router, TypeScript, Supabase (Postgres and
Auth), Tailwind, and shadcn/ui.

- **Presentation**: `src/app` (routes, layouts) and `src/components` (UI). No business
  rules, and no direct third-party API calls.
- **Application**: `src/modules/<module>/application`: use cases, authorization,
  transaction boundaries, and ports such as repository interfaces.
- **Domain**: `src/modules/<module>/domain`: Zod schemas, types, and pure functions.
  It is framework-free, with no React, Next.js, Supabase, or infrastructure imports.
  `eslint.config.mjs` enforces this; do not weaken the rule to make an import pass.
- **Infrastructure**: `src/infrastructure`: config, logging, database adapters, and
  provider clients. Server-only modules import `"server-only"`.
- Shared primitives (ids, time, errors, intervals) live in `src/modules/shared`.
- Suggestions are computed when shown, not stored. Accepting one creates an event or places
  a task, with undo.
- Calendar data preserves all-day dates (exclusive end), recurrence lines, and IANA zones.
  Never store fixed offsets as zones.
- Next.js specifics:
  - `cacheComponents` is on. Read request-time data (cookies, headers, search params,
    `Date.now()`) inside `<Suspense>`, or after `await connection()` in handlers.
  - Functions and component references (for example lucide icons) cannot be passed
    from Server to Client Components. Pass keys or data instead.
- Add an abstraction only when it marks a real boundary. Prefer explicit interfaces.

## Security rules

- Authorize on the server for every read and write. Use `requireOwned` / `canAccess`
  in `src/modules/shared/application/authorization.ts`. A non-owned record is
  reported as `not_found`.
- Every user-owned table has `owner_id` and deny-by-default RLS. RLS is a second
  control, never the only one.
- Validate all external input with Zod at the server boundary: route handlers, server
  actions, webhooks, and provider responses.
- Secrets never reach the browser:
  - Nothing secret goes under `NEXT_PUBLIC_*`. `src/infrastructure/config/env-schema.ts`
    rejects such names.
  - The Supabase secret key and OAuth refresh tokens stay server-side, encrypted at rest.
- OAuth uses `state` and PKCE with exact redirect URIs. Google Calendar is read-only
  in V1.
- Logs carry ids and metadata only, never calendar, task, goal, or document content.
  Use the redacting logger in `src/infrastructure/logging`.
- No `dangerouslySetInnerHTML` with user data. Keep the CSP and security headers in
  `next.config.ts`.
- Never commit real credentials. `.env.example` documents variables with fake values.
- Do not add MCP servers, third-party skills, or dependencies with install scripts
  without review (see `docs/SECURITY.md`).

## Testing expectations

- `tests/unit`: pure domain and application logic, including edge cases (time zones,
  DST, all-day ranges, state transitions).
- `tests/component`: React Testing Library for interactive and accessible UI.
- `tests/integration`: database, RLS, and authorization against local Supabase.
- `tests/e2e`: Playwright for critical flows on desktop and mobile viewports.
- Security-sensitive changes need negative tests: cross-user access denied,
  unauthenticated requests rejected, and invalid input refused.
- Tests run without production credentials. Never call real external services in tests.

## Coding conventions

- Strict TypeScript. No `any`, no unchecked `as` casts, no non-null `!` where a
  check is possible. Narrow with Zod or type guards.
- Domain schemas are the source of truth for types (`z.infer`). Branded ids prevent
  mixing them up.
- Throw `DomainError` with a typed code for expected failures. Error messages contain
  no user content.
- Use named exports and kebab-case file names. Each module exposes `domain/index.ts`.
- Keep functions small and pure where possible. Pass `now` in rather than reading the
  clock inside domain logic.
- UI uses semantic design tokens from `src/app/globals.css`, never raw palette colors.
  User-chosen colors (for example a life area's `color`) are data and may be applied
  inline for small accents only.
  - It must be accessible: labels, `aria-current`, focus rings, and AA contrast.
  - It must work at mobile width. Light theme only in v1.
- Prettier and ESLint are authoritative. Run `pnpm format` rather than hand-formatting.

## Documentation rules

- Record significant or hard-to-reverse decisions as an ADR in `docs/adr/`, numbered
  and following the template there.
- Update `docs/DATA_MODEL.md` when entities change, and `docs/THREAT_MODEL.md` when
  trust boundaries, integrations, or sensitive data flows change.
- Update `docs/ROADMAP.md` when milestone scope changes.
- Keep docs factual. Do not claim compliance or guaranteed security.

## Definition of Done

- [ ] Behavior matches the spec, and scope stays within the current stage's plan.
- [ ] `pnpm check` passes (typecheck, lint, format check, unit and component tests).
- [ ] `pnpm build` passes. `pnpm test:e2e` passes when routes or flows changed.
- [ ] New logic has tests, including edge cases and negative or security tests.
- [ ] Authorization is enforced server-side, input is validated, and nothing sensitive
      is logged.
- [ ] Migrations include RLS and a rollback plan (see `orbit-db-migration`).
- [ ] UI was checked on mobile and desktop, in light mode, and by keyboard.
- [ ] Docs and ADRs are updated, with no unexplained TODOs.

## How to approach changes

1. Read this file, the relevant `docs/`, and the code you will touch. For Next.js
   APIs, read `node_modules/next/dist/docs/`.
2. State a short plan and its risks. Ask before decisions that affect security, cost,
   or product direction.
3. Keep changes small and focused, one concern per PR. Preserve existing work.
4. Run the verification commands and report actual output. If a check cannot run, say
   so. Never fabricate results or claim a deploy you did not perform.
5. Review your own diff before finishing (`orbit-test-review`, plus
   `orbit-security-review` when relevant).

## Skills

Project skills live in `.agents/skills/`:

- `orbit-feature`: implement a feature end to end, from spec through tests and review.
- `orbit-security-review`: threat-model and review auth, APIs, integrations, and
  sensitive data.
- `orbit-db-migration`: schema, constraints, RLS, migrations, verification, and
  rollback.
- `orbit-test-review`: find missing tests, edge cases, and fragile assumptions.
- `orbit-release`: pre-deploy checklist. Explicit invocation only.
