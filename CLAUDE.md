# Orbit

Personal life-planning app (tasks, calendar, goals, workload). Next.js + Supabase modular monolith.

## How Claude works here

- Claude builds v1 stage by stage, with tests, per the spec
  `docs/superpowers/specs/2026-12-04-orbit-v1-design.md` (§8 Stages). Each stage has a plan in
  `docs/superpowers/plans/`, lives on its own branch, and merges to `main` only after the developer approves.
- After each stage, offer a walkthrough of what was built and why. The developer is a junior CS major
  learning from it, so explain decisions, not just changes.
- After v1, the developer writes new features; Claude writes the spec and reviews the code
  (correctness, design, naming, tests) instead of implementing.
- `docs/design/prototype.html` is the visual spec for all UI.
- Orbit's rules (this file and `.claude/rules/`) win over any plugin or skill guidance on conflict,
  including fixed coverage targets.

## Commands

- `pnpm dev` runs the app; `pnpm check` runs typecheck, lint, format check and unit tests
- `pnpm test` / `pnpm test:watch` (Vitest); `pnpm test:integration` (against local Supabase)
- `pnpm test:e2e` (Playwright); `pnpm typecheck`; `pnpm lint`; `pnpm format`
- `pnpm db:start` / `db:stop` / `db:reset` (local Supabase); `pnpm db:types` regenerates DB types
- `node learn/<file>.ts` runs a scratch script directly (Node 25 strips types)

## Architecture (modular monolith)

Follows `docs/ARCHITECTURE.md`: `src/modules/<module>/{domain,application}`, `src/infrastructure/`,
`src/app/` + `src/components/`. Import rules: `.claude/rules/architecture.md`.
Privacy and security rules: `.claude/rules/privacy-security.md` (always on).

## Which skill for which step

| Step                    | Use                                                                                    |
| ----------------------- | -------------------------------------------------------------------------------------- |
| Shape a feature / stage | `superpowers:brainstorming`, then `superpowers:writing-plans`                          |
| Bug                     | `superpowers:systematic-debugging` (evidence before fixes)                             |
| Tests                   | `superpowers:test-driven-development`                                                  |
| Review a diff           | `/code-review`, `superpowers:requesting-code-review`; `/security-review` for auth/data |
| Before saying "done"    | `superpowers:verification-before-completion`                                           |
| UI work                 | `frontend-design`, `vercel:nextjs`, `vercel:shadcn`, `vercel:react-best-practices`     |
| Database / auth         | `supabase`, `supabase-postgres-best-practices`                                         |
| Keep this file current  | `claude-md-improver`, `/revise-claude-md`                                              |

The ECC plugin is disabled for this project (`.claude/settings.json`) to avoid overlap and context cost.
