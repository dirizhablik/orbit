---
paths:
  - "src/**"
  - "tests/**"
---

# Architecture rules

Layers, by import direction (inner layers never import outer ones):

| Layer | Location | May import |
|-------|----------|------------|
| Domain | `src/modules/<m>/domain/` | other domain modules, `zod` only |
| Application | `src/modules/<m>/application/` | domain; defines ports (interfaces) |
| Infrastructure | `src/infrastructure/` | application ports, domain |
| Presentation | `src/app/`, `src/components/` | application, domain types |

- Pages and components never import infrastructure. Wire adapters in a server-only `.ts` composition
  root: `src/app/**/data.ts`, `actions.ts`, `*-action.ts` or `route.ts`.
- Domain is pure: no I/O, no `Date.now()` or randomness inside logic. Pass the clock or ID in.
- Validate untrusted input with Zod at boundaries (route handlers, adapters), then trust typed data inside.
- Prefer data + functions. A class earns its place when it holds dependencies or state
  (repositories, adapters, services, error types).
- No abstraction without a second real use. No microservices, no generic repository base classes.
- Review flag: any import that crosses a layer the wrong way is a blocking finding.
