# 0007. Zod schemas as the domain source of truth

- **Status:** Accepted
- **Date:** 2026-10-29

## Context

Entities need both compile-time types and runtime validation at server boundaries (requests,
provider payloads, database rows). Maintaining TypeScript interfaces and validators separately
leads to drift.

## Decision

- Each entity is defined once as a **Zod 4 schema** in its module's `domain/`, and its type is
  derived with `z.infer`.
- **Branded ids** (`TaskId`, `UserId`, …) and branded time primitives (`Instant`, `LocalDate`,
  `TimeZoneId`) prevent mixing values that share a representation.
- Invariants that involve several fields (`start < end`, `minTimes ≤ maxTimes`, exclusive all-day
  ends) are `refine`s on the schema, so every parse enforces them.
- Zod is a pure, dependency-free library, so it is **permitted in the domain layer** (ADR 0001's
  restrictions target frameworks and I/O).
- External input is parsed with these schemas at **server boundaries**. Trusted in-process values
  are not re-parsed.
- Behavior (transitions, calculations) lives in plain functions beside the schemas, not in
  classes.

## Alternatives considered

- **Hand-written interfaces + separate validators:** they drift apart.
- **Classes with constructors enforcing invariants:** they do not serialize across the RSC
  boundary and duplicate parsing logic.
- **Valibot / ArkType:** smaller or faster, but Zod is the ecosystem default (shadcn forms,
  tRPC-style tooling).

## Consequences

- Domain types are slightly less readable in editor hovers (inferred types). This document set
  provides the summaries.
- The domain is coupled to Zod's API, which is an acceptable, stable dependency.
