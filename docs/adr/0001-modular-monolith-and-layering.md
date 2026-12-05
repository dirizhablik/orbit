# 0001. Modular monolith with explicit layers

- **Status:** Accepted
- **Date:** 2026-10-29

## Context

Orbit starts as a single-user app maintained by a small team, but it must grow to multi-user use
and add a planning engine, calendar sync, and AI features later. Distributed systems would add
operational cost without benefit at this scale. However, a framework-shaped codebase (logic inside
React components and route handlers) would make the planning engine untestable and couple it to
Next.js and Supabase.

## Decision

- One deployable Next.js application, organized as a **modular monolith**.
- Modules live in `src/modules/<module>/` (life-areas, commitments, tasks, events, goals,
  routines, planning, capture, integrations, profile, shared). Each has a `domain/` layer and, when
  needed, an `application/` layer.
- `src/infrastructure/` holds adapters (config, logging, and later the DB, Google, and Sentry).
  `src/app/` and `src/components/` form the presentation layer.
- Dependencies point inward: presentation → application → domain; infrastructure implements
  application ports.
- Boundaries are **enforced by ESLint** in `eslint.config.mjs`: `import/no-restricted-paths` checks
  resolved paths, so relative imports cannot bypass it, and `no-restricted-imports` checks packages. Domain
  files may not import React, Next.js, Supabase, infrastructure, presentation, or application
  code. UI files may not import infrastructure directly.

## Alternatives considered

- **Microservices / separate API service:** premature. It would mean network boundaries,
  deployment complexity, and a second language or runtime.
- **Feature folders without layers:** simpler at first, but planning logic would drift into
  components.
- **Full hexagonal architecture with DI containers:** too much ceremony. Plain functions and small
  port interfaces are enough.

## Consequences

- The domain is unit-testable in Node without mocks.
- Some indirection (ports and adapters) is added, but only where an external system exists.
- Revisit if a component needs independent scaling or deployment, for example a long-running
  sync worker in V2. Extract it then, behind the existing port.
