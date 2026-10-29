---
name: orbit-feature
description: Implement an Orbit product feature end to end, from specification through domain model, use case, UI, tests, and review. Use when asked to build, add, or extend user-facing or domain behavior (tasks, events, life areas, goals, routines, planner, capture, settings). Do not use for schema-only work (use orbit-db-migration), standalone security audits (orbit-security-review), test-gap reviews (orbit-test-review), or deployments (orbit-release).
---

# orbit-feature

## Purpose

Deliver one feature as a small, reviewable change. The change respects Orbit's layers
and principles and comes with tests and docs.

## When to use

- New or changed behavior in `src/modules/*` together with the UI that exposes it.
- A roadmap item from `docs/ROADMAP.md` that spans domain, application, and presentation.

## When not to use

- Pure schema, RLS, or migration work: use `orbit-db-migration`.
- Exploratory spikes or V2/V3 features that the user has not explicitly scheduled.

## Procedure

1. **Frame the feature.** Restate the goal, the acceptance criteria, and what is out of
   scope. Check it against the product principles in `AGENTS.md`. Recommendations must
   need user approval, and the feature must not assume the user is a student. Ask when
   a requirement affects security, cost, or product direction.
2. **Read before writing.** Read the relevant `docs/ARCHITECTURE.md` and
   `docs/DATA_MODEL.md` sections, the target module, and
   `node_modules/next/dist/docs/` for any Next.js API you will use.
3. **Domain first.**
   - Add or extend Zod schemas and pure functions in `src/modules/<m>/domain`.
   - Use shared primitives from `src/modules/shared/domain`: branded ids, `Instant`,
     `LocalDate`, `TimeZoneId`, and `DomainError`.
   - Pass `now` in explicitly.
   - Write unit tests in `tests/unit/` alongside the code.
4. **Application layer.**
   - Write use cases in `src/modules/<m>/application`.
   - Each use case takes an `Actor` and validates input with Zod.
   - Each use case authorizes with `requireOwned` / `canAccess` from
     `src/modules/shared/application/authorization.ts`.
   - Each use case uses ports (repository interfaces), not concrete clients.
5. **Persistence.** If tables, columns, or policies change, stop and run
   `orbit-db-migration` before continuing.
6. **Infrastructure.**
   - Adapters live in `src/infrastructure`, import `"server-only"`, and map provider
     errors to `DomainError`.
   - External calls are retry-safe and idempotent.
7. **Presentation.**
   - Server Components read data. Mutations go through server actions or route handlers
     that call use cases.
   - Respect `cacheComponents`: read request-time data inside `<Suspense>` or after
     `connection()`.
   - Don't pass functions or component references from server to client.
   - Use shadcn/ui primitives and semantic tokens. Cover empty, loading, and error
     states. Make the UI accessible.
8. **Security pass.** If the change touches auth, sessions, OAuth, external APIs, file
   uploads, or sensitive content, run `orbit-security-review`.
9. **Tests.**
   - Component tests in `tests/component/` for interactive UI.
   - Integration tests in `tests/integration/` for repository and RLS behavior.
   - E2E tests in `tests/e2e/` for critical flows.
   - Negative tests for cross-user access.
10. **Review.** Run `orbit-test-review` on the diff and fix what it finds.
11. **Docs.** Update `docs/DATA_MODEL.md`, `docs/THREAT_MODEL.md`, and
    `docs/ROADMAP.md` as relevant. Add an ADR for significant decisions.
12. **Verify.** Run `pnpm check` and `pnpm build`, plus `pnpm test:e2e` when routes or
    flows changed. For UI changes, view the change at mobile and desktop widths, in
    light and dark mode.

## Expected output

A summary in this shape:

```
Feature: <name>
Scope: <in> / Out of scope: <out>
Changes: <files grouped by layer>
Authorization: <how ownership is enforced, and which negative tests cover it>
Tests added: <list>
Verification: <commands run, with their actual pass/fail results>
Docs/ADRs: <updated files>
Follow-ups: <known gaps>
```

## Verification

Every command in step 12 has been run and its real output reported. A failing or
skipped check is reported as such, never as passing.

## Boundaries & limitations

- One feature per change. Do not refactor unrelated code in the same change.
- Do not introduce LLM calls, background workers, or new infrastructure without an ADR
  and explicit approval.
- Do not add dependencies without checking maintenance, install scripts, and
  necessity. `pnpm-workspace.yaml` enforces a 7-day minimum release age.
