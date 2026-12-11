# Orbit

**Your life, in motion.** Orbit is a personal life-planning platform that helps you balance
responsibilities, goals, relationships, interests, and time across every area of life you value.
It recommends; you decide.

> **Status: Stage 2 (your real data) done.** On top of Stage 1 (sign-in, profile, life areas, RLS,
> export, account deletion), Today and Week show your Google Calendar events and Canvas due dates,
> connected in Settings → Connections. The v1 plan is in
> [docs/superpowers/specs/2026-12-04-orbit-v1-design.md](docs/superpowers/specs/2026-12-04-orbit-v1-design.md)
> (section 8, Stages); see [docs/ROADMAP.md](docs/ROADMAP.md).

## Run it locally

Needs Node 24 (see `.nvmrc`), pnpm via `corepack enable`, and Docker (for local Supabase).

```bash
pnpm install
pnpm db:start                    # local Supabase (Postgres, Auth, Mailpit)
pnpm supabase status -o env      # prints the local URL and keys; copy them into .env.local
pnpm dev                         # http://localhost:3000
```

In `.env.local` set `NEXT_PUBLIC_SUPABASE_URL` (the `API_URL`), `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
(`PUBLISHABLE_KEY`) and `SUPABASE_SECRET_KEY` (`SECRET_KEY`). See `.env.example`; never commit real values.

Sign in with any email address. The magic link is delivered to Mailpit at
<http://localhost:54324>; open the message and click the link.

## Google sign-in

Optional. Until it is set up, "Continue with Google" leads to a Google error page.

1. In Google Cloud, create an OAuth client of type Web application.
2. Add the authorized redirect URI `http://127.0.0.1:54321/auth/v1/callback`.
3. Put the client id and secret in the environment Supabase reads, as
   `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID` and `SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET`
   (for example in `supabase/.env`, which is git-ignored).
4. Restart Supabase: `pnpm db:stop && pnpm db:start`.

## Connect Google Calendar (local)

Optional; Canvas works without it. This reuses the OAuth client from Google sign-in above.

1. In the existing Google client, add the redirect URI
   `http://localhost:3000/api/connections/google/callback`.
2. Under Data access, add the scopes `…/auth/calendar.calendarlist.readonly` and
   `…/auth/calendar.events.readonly`.
3. Click Audience → Publish app.
4. Put the client id and secret in `.env.local` as `GOOGLE_OAUTH_CLIENT_ID` /
   `GOOGLE_OAUTH_CLIENT_SECRET`.
5. Generate `TOKEN_ENCRYPTION_KEY` and `CRON_SECRET` (for example `openssl rand -base64 32` for
   each) and put them in `.env.local`. The encryption key protects stored tokens and Canvas feed
   links; without it, Connections say they aren't set up.

Then restart `pnpm dev` and use Settings → Connections → Google Calendar → Connect.

## AI for Ask Orbit (optional)

Ask Orbit answers the questions its rules know without any AI. With an AI connection, a question
the rules can't read is sent (with today's date, weekday, time, zone and the user's area names,
nothing else) to any OpenAI-compatible chat completions API, and only for users who turn on
Settings → Data and privacy → Use AI for Ask Orbit.

1. In `.env.local` set all three of `AI_BASE_URL`, `AI_API_KEY` and `AI_MODEL` (with any missing,
   the switch says "AI isn't set up"). For Google Gemini the base URL is
   `https://generativelanguage.googleapis.com/v1beta/openai/` and the key comes from Google AI Studio.
2. Set `AI_PROVIDER_NAME` to the name users see in Settings (e.g. `Google Gemini`); unset, the base
   URL's host is shown.
3. Set `AI_NO_TRAINING=true` only when the provider account doesn't use the text for training.
   For Gemini, turn billing on for the project first: the free tier may use prompts to improve
   Google's models, so leave it unset until billing is on.

Then restart `pnpm dev`. Never put these in a `NEXT_PUBLIC_` variable; the key is server-only.

Auth rate limits in `supabase/config.jsonc` are local-only. Never run `supabase config push`; production limits are set in the Supabase dashboard.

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
| `pnpm test:integration` | Integration tests against local Supabase (`pnpm db:start` first)              |
| `pnpm test:e2e`         | End-to-end tests: builds the app, runs it against local Supabase and Mailpit  |
| `pnpm check`            | typecheck, lint, format check, and tests                                      |

## Repository map

```
src/
  app/               Routes (App Router). (app)/ holds the signed-in shell; api/health is the health check.
  components/        UI: layout/ (shell, navigation), ui/ (shadcn primitives), shared pieces.
  modules/<module>/  Domain (pure Zod schemas + logic) and application (use cases, ports) per module.
  infrastructure/    Adapters: config/env validation, structured logging (later: DB, Google, Sentry).
  lib/               Small framework-agnostic utilities.
tests/               unit/, component/, integration/ (local Supabase), e2e/
supabase/            Database migrations (profiles, life_areas)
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
