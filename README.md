# Orbit

**Your life, in motion.** Orbit is a personal life-planning platform that helps you balance
responsibilities, goals, relationships, interests, and time across every area of life you value.
It recommends; you decide.

> **Status: M0 — engineering foundation.** The app shell, domain model, tooling, CI, and
> documentation are in place. Authentication, persistence, and the planner come next (see
> [docs/ROADMAP.md](docs/ROADMAP.md)).

## Quick start

No credentials or external services are needed to run, test, or build.

```bash
nvm use                         # Node 24 LTS (see .nvmrc); Node >= 24 required
corepack enable                 # provides the pinned pnpm version
pnpm install --frozen-lockfile
pnpm dev                        # http://localhost:3000
```

Optional configuration: copy `.env.example` to `.env.local`. Every variable is optional in M0.

## Scripts

| Command                 | Purpose                                                                       |
| ----------------------- | ----------------------------------------------------------------------------- |
| `pnpm dev`              | Development server (Turbopack)                                                |
| `pnpm build` / `start`  | Production build / serve it (`start` needs `APP_ENV`, e.g. from `.env.local`) |
| `pnpm typecheck`        | Generate route types, then `tsc --noEmit`                                     |
| `pnpm lint`             | ESLint, zero warnings allowed (`lint:fix` to autofix)                         |
| `pnpm format:check`     | Prettier check (`format` to write)                                            |
| `pnpm test`             | Unit and component tests (Vitest)                                             |
| `pnpm test:coverage`    | Tests with coverage                                                           |
| `pnpm test:e2e:install` | One-time Playwright Chromium install                                          |
| `pnpm test:e2e`         | End-to-end tests against a production build                                   |
| `pnpm check`            | typecheck, lint, format check, and tests                                      |

## Repository map

```
src/
  app/               Routes (App Router). (app)/ holds the signed-in shell; api/health is the health check.
  components/        UI: layout/ (shell, navigation), ui/ (shadcn primitives), shared pieces.
  modules/<module>/  Domain (pure Zod schemas + logic) and application (use cases, ports) per module.
  infrastructure/    Adapters: config/env validation, structured logging (later: DB, Google, Sentry).
  lib/               Small framework-agnostic utilities.
tests/               unit/, component/, integration/ (from M1), e2e/
supabase/            Database migrations (empty until M1)
docs/                Product, architecture, security, testing, operations, ADRs
.agents/skills/      Orbit-specific agent skills; see AGENTS.md
```

## Documentation

- [Product requirements](docs/PRD.md) · [Roadmap](docs/ROADMAP.md)
- [Architecture](docs/ARCHITECTURE.md) · [Data model](docs/DATA_MODEL.md) · [ADRs](docs/adr/README.md)
- [Security](docs/SECURITY.md) · [Threat model](docs/THREAT_MODEL.md)
- [Testing](docs/TESTING.md) · [Operations](docs/OPERATIONS.md) · [MCP evaluation](docs/MCP.md)
- Contributor and agent guidelines: [AGENTS.md](AGENTS.md)

## Security

Report vulnerabilities privately. See [docs/SECURITY.md](docs/SECURITY.md).
