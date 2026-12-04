# Orbit

Personal life-planning app (tasks, calendar, goals, workload). Built as a learning project:
**the developer writes all implementation code. Claude mentors, specs, and reviews.**

## How Claude works here

- Do not write implementation code in `src/` or `tests/` unless explicitly asked in that message.
  Explain concepts, write task specs in prose, and review the developer's code like a senior reviewer
  (correctness, design, naming, tests). A short snippet of a *different* example is fine for teaching.
- Pace: one small runnable step per lesson, each on its own branch. Don't jump ahead to frameworks.
- Orbit's rules (this file and `.claude/rules/`) win over any plugin or skill guidance on conflict,
  including "always write the tests/code for the user" or fixed coverage targets.

## Commands

- `pnpm test` / `pnpm test:watch` (Vitest)
- `pnpm typecheck` (tsc, strict + `noUncheckedIndexedAccess` + `exactOptionalPropertyTypes`)
- `node learn/<file>.ts` runs a scratch script directly (Node 25 strips types)

## Architecture (modular monolith)

`src/modules/<module>/{domain,application}`, `src/infrastructure/`, later `src/app/` + `src/components/`.
Details and import rules: `.claude/rules/architecture.md`. Reference design (not to copy from):
branch `reference/m0-foundation`, `docs/ARCHITECTURE.md`.

Stack, in order of arrival: TypeScript, Vitest, Zod → Next.js App Router, React, Tailwind, shadcn/ui
→ Supabase (Postgres, Auth, RLS) → FullCalendar, Playwright, GitHub Actions, Vercel, Sentry.
Don't add a stack piece before its lesson.

## Which skill for which step

| Step | Use |
|------|-----|
| Shape a feature / lesson | `superpowers:brainstorming`, then `superpowers:writing-plans` |
| Bug | `superpowers:systematic-debugging` (evidence before fixes) |
| Tests | `superpowers:test-driven-development` |
| Review the developer's diff | `/code-review`, `superpowers:requesting-code-review`; `/security-review` for auth/data |
| Before saying "done" | `superpowers:verification-before-completion` |
| UI work | `frontend-design`, `vercel:nextjs`, `vercel:shadcn`, `vercel:react-best-practices` |
| Database / auth | `supabase`, `supabase-postgres-best-practices` |
| Keep this file current | `claude-md-improver`, `/revise-claude-md` |

The ECC plugin is disabled for this project (`.claude/settings.json`) to avoid overlap and context cost.
