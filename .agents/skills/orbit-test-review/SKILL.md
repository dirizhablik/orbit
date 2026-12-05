---
name: orbit-test-review
description: Review an Orbit diff or module for missing tests, untested edge cases, regressions, flaky or fragile tests, and hidden assumptions, especially around time zones, DST, all-day and recurring events, planning logic, and cross-user authorization. Use before opening a PR, after implementing a feature, or when asked to assess test coverage. Not for writing the feature itself (orbit-feature) or for a full security audit (orbit-security-review).
---

# orbit-test-review

## Purpose

Make sure tests would catch the bugs most likely to hurt Orbit users: wrong times, lost
or duplicated items, leaked data, and silent planner mistakes.

## When to use

- A diff is ready for review or a PR is about to open.
- A bug was found. Use it to identify the missing regression test.
- Coverage of a module in `src/modules/*` is being assessed.

## When not to use

- Measuring line coverage for its own sake. Prefer meaningful cases over percentages.

## Procedure

1. **Inventory the change.** List changed functions, components, routes, and
   migrations. For each, find existing tests in `tests/unit`, `tests/component`,
   `tests/integration`, and `tests/e2e`.
2. **Pick the right layer.**
   - Pure logic belongs in unit tests.
   - Interactive UI and accessibility belong in component tests.
   - Database, RLS, and adapters belong in integration tests.
   - Critical user flows on desktop and mobile belong in e2e tests.
   - Async Server Components are covered by e2e tests, since Vitest cannot render them.
3. **Enumerate edge cases** with `references/edge-cases.md`. Write down the ones that
   apply and are not covered.
4. **Check authorization coverage.**
   - Every new read or write path needs a test that another user's id yields
     `not_found`.
   - Every new read or write path needs a test that a missing actor is rejected.
5. **Check failure paths.**
   - Invalid input is rejected by Zod.
   - `DomainError` codes are asserted, not only that something threw.
   - Provider errors and retries are covered.
6. **Assess fragility.**
   - No reliance on the machine's time zone, the current date, or `Math.random`.
     Inject `now` and fixed zones; Vitest's fake timers are an option.
   - No network calls in tests. No ordering dependencies.
   - Prefer role and label queries (`getByRole`) over CSS selectors or snapshots.
7. **Look for regressions.** Check whether changed behavior breaks callers, e2e
   selectors, or documented contracts in `docs/DATA_MODEL.md`.
8. **Fix in scope.** Add the missing high-value tests. List lower-priority gaps
   separately.
9. **Run.** `pnpm test`, plus `pnpm test:e2e` if flows changed. Report the actual
   results.

## Expected output

```
Reviewed: <diff/module>
Coverage map: <unit|component|integration|e2e → files>
Gaps (ranked):
  1. <scenario> — <why it matters> — <layer> — <added|open>
Fragile assumptions: <list with file:line>
Tests added: <files>
Results: <command → pass/fail counts>
```

## Verification

- New tests fail without the fix or feature. Revert locally or reason about it
  explicitly.
- The suite is green and has no `.only` or skipped tests left behind. CI should never
  silently skip.

## Boundaries & limitations

- Integration tests need local Supabase (Docker). If it is unavailable, list them as
  open. Do not mark them done.
- Do not weaken assertions or delete tests to make a suite pass.
