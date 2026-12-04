# Stage 1: Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A signed-in student opens a real Orbit: the prototype's shell (top tabs, avatar menu, add bar) over empty pages, their profile and default life areas stored in Postgres behind RLS, with export and account deletion working.

**Architecture:** Start from the `reference/m0-foundation` tree (Next.js 16 App Router modular monolith, strict layers enforced by ESLint), merge the developer's Claude setup and `learn/` scripts into it, trim what the spec dropped, then add Supabase (local via the CLI in Docker), `@supabase/ssr` session handling in `src/proxy.ts`, repositories behind application ports, and the shell restyled to the prototype.

**Tech Stack:** Next.js 16, React 19, TypeScript 6 (strict), Tailwind 4 + shadcn/ui, Zod 4, Supabase (Postgres, Auth, RLS) with `@supabase/ssr` and `@supabase/supabase-js`, Supabase CLI, Vitest 4, Playwright, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-04-orbit-v1-design.md` (Stage 1 in §8; data model §6.2; auth §7.1; design system §7.6; privacy §7.8; repo model §10).

## Global Constraints

- Layers: domain imports only `zod` and other domains; application imports domain; infrastructure implements application ports; UI never imports `@/infrastructure/*` except in route handlers / server actions acting as composition roots (`.claude/rules/architecture.md`, enforced by the reference `eslint.config.mjs`).
- Every user table: `owner_id uuid not null references auth.users(id) on delete cascade`, RLS enabled, policies `to authenticated` using `(select auth.uid()) = owner_id` and `with check` on insert/update.
- Logs and errors carry ids and error codes only; never titles, names, emails, notes (use the reference `redact()` logger).
- Secrets never under `NEXT_PUBLIC_`; `SUPABASE_SECRET_KEY` is used only in `src/infrastructure/supabase/admin.ts` (`server-only`).
- Domain code never reads the clock; callers pass `now: Instant`.
- Light theme only. Tokens copied verbatim from the prototype: `--bg #f6f6f4`, `--surface #ffffff`, `--ink #1a1d24`, `--muted #5f6470`, `--faint #8a8f99`, `--line #e4e4e0`, `--hover #efefec`, `--overdue #c8352b`, `--school #3563d9`, `--taekwondo #e06c1f`, `--dance #c2459a`, `--gym #2e9e6a`, `--career #9a7412`, `--friends #0e8fa0`, `--hobbies #7a63d6`, `--r-sm 6px`, `--r-md 10px`; body `400 15px/1.5 "General Sans"`; focus ring `2px solid var(--school)`.
- Font: General Sans 400/500/600, self-hosted woff2 via `next/font/local` (no request to fontshare at runtime).
- Copy: sentence case, plain verbs, no exclamation marks; errors say what happened and what to do.
- pnpm policy from the reference stays (`minimumReleaseAge: 10080`); any package with an install script must be added to `onlyBuiltDependencies` deliberately.
- Node ≥ 24 (`.nvmrc`), pnpm 10.32.1.

## Review Focus

1. **Open redirect through `next` on `/auth/callback`.** `next=//evil.com` or `next=https://evil.com` must land on `/`. Test in Task 7 (`safeNextPath`).
2. **Expired or reused magic link.** The callback gets an error or a dead code; the user should land on `/sign-in` with "That link has expired. Send a new one." and no crash. Test in Task 7 (route handler test) and E2E in Task 10.
3. **A deleted account's leftover session.** After deletion, another tab with the old cookie must be sent to `/sign-in`, and its JWT must read zero rows. Test in Task 9 (integration) and Task 10 (E2E).
4. **Moving a row to another user.** An `update ... set owner_id = <other user>` must be rejected by `with check`. Test in Task 4 (integration).
5. **Default areas seeded twice** (two tabs on first load, or a retry). Must not create duplicates. Test in Task 6 (use case) and Task 4 (unique index).

---

### Task 1: Assemble the Stage 1 branch

**Files:**
- Branch: `stage-1/foundation`, created from `reference/m0-foundation`, then `git merge new-version`
- Keep from `new-version`: `.claude/**`, `learn/**`, `docs/superpowers/**`, `.gitignore` entries
- Keep from reference on conflict: `package.json`, `pnpm-lock.yaml`, `tsconfig.json`, `README.md`, `src/modules/tasks/domain/task.ts`
- Create: `docs/design/prototype.html` (copy of `~/.gstack/projects/dirizhablik-orbit/designs/design-system-20261203/preview-daily.html`)
- Delete: `prototype/index.html`

**Interfaces:**
- Produces: a branch where `pnpm check` passes with the reference code plus the developer's setup.

- [ ] **Step 1: Commit the pending work on `new-version`** (`.gitignore`, `docs/superpowers/specs/…`, `docs/superpowers/plans/…`) as `docs: Orbit v1 design and Stage 1 plan`. Leave `prototype/` untracked.
- [ ] **Step 2: Create the branch and merge**

```bash
git switch -c stage-1/foundation reference/m0-foundation
git merge new-version -m "chore: merge developer setup into the foundation"
```
Resolve conflicts with the keep-lists above. `learn/` is added to `tsconfig.json` `exclude` if typecheck picks it up.
- [ ] **Step 3: Add `docs/design/prototype.html`, delete `prototype/`.**
- [ ] **Step 4: Verify**

Run: `pnpm install --frozen-lockfile && pnpm check`
Expected: typecheck, lint, format check and all unit/component tests pass.
- [ ] **Step 5: Commit** `chore: start Stage 1 from the reference foundation`.

### Task 2: Trim what the spec dropped

**Files:**
- Delete: `src/modules/commitments/**`, `src/modules/planning/domain/planning-proposal.ts`, `src/modules/planning/domain/time-block.ts`, `tests/unit/domain/planning-proposal.test.ts`, `src/components/layout/theme-toggle.tsx`, `src/components/providers/theme-provider.tsx`, `tests/component/theme-toggle.test.tsx`
- Modify: `src/modules/shared/domain/ids.ts` (remove `CommitmentId`, `ResourceId`, `TimeBlockId`, `PlanningProposalId`), `src/modules/planning/domain/index.ts`, `src/modules/profile/domain/user-profile.ts` (drop `theme` preference), `src/app/layout.tsx` (no ThemeProvider), `src/app/globals.css` (remove `.dark` block), `package.json` (remove `next-themes`), `tests/unit/domain/schemas.test.ts` and `tests/unit/domain/entities.test.ts` where they reference removed schemas
- Modify: `docs/adr/0005-proposals-separate-from-schedule.md` status → `Superseded by docs/superpowers/specs/2026-12-04-orbit-v1-design.md §6.2`; `docs/ARCHITECTURE.md` module table and `docs/DATA_MODEL.md` (remove commitments/proposals rows, add one line pointing to the spec for the v1 data model)

**Interfaces:**
- Produces: `UserPreferencesSchema = { weekStartsOn: "monday" | "sunday", timeFormat: "12h" | "24h" }` (defaults `monday`, `12h`).

- [ ] **Step 1: Update `tests/unit/domain/schemas.test.ts`**: a test `parses preferences without a theme` asserting `UserPreferencesSchema.parse({})` equals `{ weekStartsOn: "monday", timeFormat: "12h" }` and that `"theme" in result` is false.
- [ ] **Step 2: Run** `pnpm test tests/unit/domain/schemas.test.ts`. Expected: FAIL (theme still present).
- [ ] **Step 3: Delete and modify the files listed.**
- [ ] **Step 4: Run** `pnpm check`. Expected: PASS, and `grep -rn "next-themes\|PlanningProposal\|Commitment\|TimeBlock" src tests` prints nothing.
- [ ] **Step 5: Commit** `refactor: drop proposals, commitments and dark mode per v1 spec`.

### Task 3: Rewrite CLAUDE.md and AGENTS.md for the new roles

**Files:**
- Modify: `CLAUDE.md`, `AGENTS.md`

- [ ] **Step 1: Rewrite `CLAUDE.md`.** Keep the Commands, Architecture and skill table sections (update commands to the reference scripts plus `db:*` and `test:integration` from Task 4). Replace "How Claude works here" with: Claude builds v1 stage by stage per the spec (each stage on its own branch, merged after the developer approves); after each stage Claude offers a walkthrough; after v1 the developer writes new features and Claude specs and reviews them; Orbit rules still win over plugin guidance. Point to the spec and `docs/design/prototype.html` as the visual spec. Remove "Don't add a stack piece before its lesson".
- [ ] **Step 2: Make `AGENTS.md` agree** (same roles paragraph, same spec pointer).
- [ ] **Step 3: Verify** `pnpm format:check`. Expected: PASS.
- [ ] **Step 4: Commit** `docs: Claude builds v1; developer learns through walkthroughs`.

### Task 4: Local Supabase, first migration, RLS integration tests

**Files:**
- Modify: `package.json` (devDependency `supabase`; scripts `db:start` = `supabase start`, `db:stop`, `db:reset` = `supabase db reset`, `db:types` = `supabase gen types typescript --local > src/infrastructure/db/database.types.ts`, `test:integration` = `vitest run --project integration`), `pnpm-workspace.yaml` (`onlyBuiltDependencies: [supabase]`)
- Create: `supabase/config.toml` (via `pnpm supabase init`), `supabase/migrations/20261204000000_profiles_and_life_areas.sql`, `src/infrastructure/db/database.types.ts` (generated), `tests/integration/helpers.ts`, `tests/integration/rls.test.ts`
- Modify: `vitest.config.mts` (add project `integration`, environment `node`, include `tests/integration/**/*.test.ts`, `fileParallelism: false`; exclude it from the default `pnpm test` run)

**Interfaces:**
- Produces (SQL): tables `public.profiles(id uuid pk references auth.users on delete cascade, display_name text not null check (char_length(display_name) between 1 and 100), time_zone text not null default 'UTC', week_starts_on text not null default 'monday' check (in monday,sunday), time_format text not null default '12h' check (in 12h,24h), onboarding_status text not null default 'not_started' check (in not_started,in_progress,completed), ai_enabled boolean not null default false, created_at timestamptz not null default now(), updated_at timestamptz not null default now())` and `public.life_areas(id uuid pk default gen_random_uuid(), owner_id …, name text not null check (char_length(trim(name)) between 1 and 200), kind text not null check (in the 9 LifeAreaKind values), color text not null check (color ~ '^#[0-9a-fA-F]{6}$'), description text check (char_length(description) <= 10000), weight int not null check (between 0 and 10), sort_order int not null check (>= 0), archived_at timestamptz, created_at, updated_at)`.
- Produces: unique index `life_areas_owner_name_active` on `(owner_id, lower(name)) where archived_at is null`; index on `life_areas(owner_id, sort_order)`.
- Produces: trigger function `public.set_updated_at()` on both tables; trigger `on_auth_user_created` → `public.handle_new_user()` (`security definer`, `set search_path = ''`) inserting a profile with `display_name = coalesce(nullif(new.raw_user_meta_data->>'full_name',''), split_part(new.email,'@',1))`.
- Produces (tests): `createTestUser(label: string): Promise<{ id: string; client: SupabaseClient<Database> }>` (admin `createUser` with `email_confirm: true` and a random password, then `signInWithPassword` on a fresh publishable-key client), `adminClient(): SupabaseClient<Database>`, `anonClient()`. Env read from `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` (documented: `pnpm supabase status -o env`).

Policies (copy this shape for every later table):
```sql
alter table public.life_areas enable row level security;
create policy "owners read"   on public.life_areas for select to authenticated using ((select auth.uid()) = owner_id);
create policy "owners insert" on public.life_areas for insert to authenticated with check ((select auth.uid()) = owner_id);
create policy "owners update" on public.life_areas for update to authenticated using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy "owners delete" on public.life_areas for delete to authenticated using ((select auth.uid()) = owner_id);
```
`profiles` gets select and update policies on `id`; no insert or delete policy (the trigger inserts; deletion cascades from `auth.users`).

- [ ] **Step 1: Add the CLI and init.** `pnpm add -D supabase`, `pnpm supabase init`. In `config.toml`: `[auth] site_url = "http://localhost:3000"`, `additional_redirect_urls = ["http://localhost:3000/auth/callback"]`, `[auth.external.google] enabled = true`, `client_id = "env(SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID)"`, `secret = "env(SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET)"`, `skip_nonce_check = true` (local only).
- [ ] **Step 2: Write `tests/integration/rls.test.ts`** with these tests (each creates fresh users A and B):
  - `a new user gets a profile` — A selects `profiles`; exactly one row, `id === A.id`, `time_zone === "UTC"`, `onboarding_status === "not_started"`.
  - `users cannot read each other's rows` — B inserts an area; A's `select` on `life_areas` returns `[]`; A's `select` on `profiles` returns only A.
  - `users cannot write each other's rows` — A's `update life_areas set name='x' where id=<B's>` affects 0 rows; A's `delete` affects 0 rows; B's row is unchanged (checked with admin).
  - `a row cannot be moved to another user` — A inserts an area, then `update set owner_id = B.id` returns an RLS error; the row still belongs to A.
  - `inserting for another user is rejected` — A inserts with `owner_id: B.id`; error code `42501`.
  - `anonymous clients see nothing` — `anonClient()` selects both tables; `[]`.
  - `duplicate active area names are rejected` — A inserts "School" twice (different case: "school"); second fails with `23505`.
  - `deleting the auth user deletes everything` — admin `deleteUser(A.id)`; admin selects `profiles` and `life_areas` where owner/id = A.id → `[]`.
- [ ] **Step 3: Run** `pnpm db:start && pnpm test:integration`. Expected: FAIL (tables don't exist).
- [ ] **Step 4: Write the migration** per the Interfaces above. Run `pnpm db:reset && pnpm db:types`.
- [ ] **Step 5: Run** `pnpm test:integration`. Expected: all 8 PASS. Then `pnpm check`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(db): profiles and life areas with RLS and integration tests`.

### Task 5: Env contract and Supabase clients

**Files:**
- Modify: `src/infrastructure/config/env-schema.ts`, `.env.example`, `tests/unit/infrastructure/env.test.ts`
- Create: `src/infrastructure/supabase/server.ts`, `src/infrastructure/supabase/browser.ts`, `src/infrastructure/supabase/admin.ts`

**Interfaces:**
- Produces: `ServerEnvSchema` requires `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` when `APP_ENV` is `staging` or `production` (refinement with a message naming the missing variable); optional otherwise.
- Produces: `createServerSupabase(): Promise<SupabaseClient<Database>>` (`server-only`, `@supabase/ssr` `createServerClient` with `await cookies()` get/set), `createBrowserSupabase(): SupabaseClient<Database>` (publishable key only), `createAdminSupabase(): SupabaseClient<Database>` (`server-only`, secret key, `auth: { persistSession: false }`). All three throw `DomainError("validation_failed", "Supabase is not configured")` when URL or key is missing.

- [ ] **Step 1: Tests in `env.test.ts`:** `requires Supabase URL and key in production` (parse with `APP_ENV=production` and neither set → throws, message contains `NEXT_PUBLIC_SUPABASE_URL`), `allows missing Supabase in development` (passes), `rejects the secret key under a public name` (existing behavior still holds for `NEXT_PUBLIC_SUPABASE_SECRET_KEY`).
- [ ] **Step 2: Run** `pnpm test tests/unit/infrastructure/env.test.ts`. Expected: first test FAILS.
- [ ] **Step 3: Implement the refinement and the three client factories**; add `@supabase/ssr` and `@supabase/supabase-js`; update `.env.example` with the local values' names and the Google provider variables (`SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID`, `SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET`).
- [ ] **Step 4: Run** `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(infra): strict Supabase env and server, browser and admin clients`.

### Task 6: Profile and life-area repositories and use cases

**Files:**
- Create: `src/modules/profile/application/profile-repository.ts`, `src/modules/profile/application/use-cases.ts`, `src/modules/life-areas/application/life-area-repository.ts`, `src/modules/life-areas/application/use-cases.ts`, `src/infrastructure/db/profile-repository.ts`, `src/infrastructure/db/life-area-repository.ts`, `src/infrastructure/db/mappers.ts`
- Modify: `src/modules/life-areas/domain/life-area.ts` (`DEFAULT_LIFE_AREAS`)
- Test: `tests/unit/application/profile.test.ts`, `tests/unit/application/life-areas.test.ts`, `tests/unit/application/fakes.ts`, `tests/integration/repositories.test.ts`

**Interfaces:**
- Consumes: `Actor`, `requireActor`, `requireOwned` (reference `shared/application`); `UserProfile`, `LifeArea` schemas.
- Produces ports:
  - `ProfileRepository { get(userId: UserId): Promise<UserProfile | null>; update(userId: UserId, patch: ProfilePatch): Promise<UserProfile> }` where `ProfilePatch = Partial<Pick<UserProfile, "displayName" | "timeZone" | "onboardingStatus">> & { preferences?: Partial<UserPreferences> }`.
  - `LifeAreaRepository { list(ownerId: UserId): Promise<LifeArea[]>; insertMany(ownerId: UserId, areas: readonly LifeAreaTemplate[], now: Instant): Promise<void> }` — `insertMany` ignores rows that hit the active-name unique index (`on conflict do nothing` via `upsert` with `ignoreDuplicates`).
- Produces use cases (all take `actor: Actor | null` first and call `requireActor`):
  - `getProfile(actor, deps: { profiles }): Promise<UserProfile>` — throws `DomainError("not_found")` if missing.
  - `updateProfile(actor, input: unknown, deps): Promise<UserProfile>` — parses `input` with `ProfileUpdateSchema = z.object({ displayName: …optional, timeZone: TimeZoneIdSchema.optional(), weekStartsOn, timeFormat optional }).strict()`.
  - `completeFirstRun(actor, browserTimeZone: unknown, deps: { profiles, areas }, now: Instant): Promise<UserProfile>` — only when `onboardingStatus === "not_started"`: sets `timeZone` (if it parses; else keeps `UTC`), seeds `DEFAULT_LIFE_AREAS` if the user has no areas, sets status `in_progress`. Otherwise returns the profile unchanged.
  - `listLifeAreas(actor, deps): Promise<LifeArea[]>` sorted by `sortOrder`.
- Produces: `DEFAULT_LIFE_AREAS` = School (`academics`, `#3563d9`, 7), Career (`career`, `#9a7412`, 6), Gym (`fitness`, `#2e9e6a`, 5), Friends (`relationships`, `#0e8fa0`, 6), Clubs (`clubs`, `#c2459a`, 4), Hobbies (`hobbies`, `#7a63d6`, 4), Rest (`wellbeing`, `#8a8f99`, 7).

- [ ] **Step 1: Write unit tests** with in-memory fakes in `tests/unit/application/fakes.ts` (`FakeProfileRepository`, `FakeLifeAreaRepository` implementing the ports):
  - `getProfile requires a signed-in actor` → `requireActor` throws `unauthenticated` for `null`.
  - `updateProfile rejects unknown fields` (`{ isAdmin: true }` → `validation_failed`).
  - `updateProfile rejects a fixed-offset time zone` (`"+05:00"` → `validation_failed`).
  - `completeFirstRun sets the browser time zone and seeds 7 areas` (`"America/New_York"` → profile tz set, 7 areas, status `in_progress`).
  - `completeFirstRun keeps UTC for an invalid zone` (`"Mars/Base"`).
  - `completeFirstRun twice seeds once` (second call returns unchanged profile; still 7 areas).
  - `completeFirstRun does not seed when the user already has areas`.
- [ ] **Step 2: Run** `pnpm test tests/unit/application`. Expected: FAIL (modules missing).
- [ ] **Step 3: Implement ports, use cases, `DEFAULT_LIFE_AREAS`, then the Supabase adapters** (row ↔ domain mapping in `mappers.ts`, parsing rows through the Zod schemas; adapters take a `SupabaseClient<Database>` in their constructor).
- [ ] **Step 4: Add `tests/integration/repositories.test.ts`:** `profile adapter round-trips an update`, `insertMany twice keeps 7 areas` (run both calls concurrently with `Promise.all`).
- [ ] **Step 5: Run** `pnpm test && pnpm test:integration`. Expected: PASS. `pnpm lint` passes (no layer violations).
- [ ] **Step 6: Commit** `feat: profile and life-area use cases with Supabase adapters`.

### Task 7: Session, proxy with nonce CSP, sign-in and callback

**Files:**
- Create: `src/proxy.ts`, `src/infrastructure/auth/get-actor.ts`, `src/infrastructure/http/csp.ts`, `src/infrastructure/http/safe-next.ts`, `src/app/sign-in/page.tsx`, `src/app/sign-in/sign-in-form.tsx` (client), `src/app/sign-in/actions.ts`, `src/app/auth/callback/route.ts`, `src/app/auth/sign-out/route.ts`
- Modify: `next.config.ts` (remove the static CSP header; keep the other security headers)
- Test: `tests/unit/infrastructure/csp.test.ts`, `tests/unit/infrastructure/safe-next.test.ts`, `tests/unit/app/auth-callback.test.ts`

**Interfaces:**
- Produces: `buildCsp(nonce: string, opts: { dev: boolean; supabaseUrl?: string }): string` — `script-src 'self' 'nonce-<n>' 'strict-dynamic'` (+ `'unsafe-eval'` in dev), `connect-src 'self' <supabaseUrl>` (+ `ws:` in dev), all other directives as the reference `next.config.ts`.
- Produces: `safeNextPath(next: string | null): string` — returns `next` only if it starts with `/`, does not start with `//` or `/\`, and parses as a same-origin URL; otherwise `"/"`.
- Produces: `getActor(): Promise<Actor | null>` (`server-only`; `createServerSupabase().auth.getClaims()`, `sub` parsed with `UserIdSchema`; `null` on any failure).
- Produces: `src/proxy.ts` `export async function proxy(request: NextRequest)` — refreshes the Supabase session cookies, sets `x-nonce` request header and the CSP response header; `config.matcher` excludes `_next/static`, `_next/image`, `favicon`, font files.
- Produces: server action `sendMagicLink(formData: FormData): Promise<{ ok: true } | { ok: false; message: string }>` — email parsed with `z.email()`; `signInWithOtp({ email, options: { emailRedirectTo: <origin>/auth/callback } })`; Supabase rate-limit error → `"Too many tries. Wait a minute and try again."`.
- Produces: client `signInWithGoogle()` in `sign-in-form.tsx` — `createBrowserSupabase().auth.signInWithOAuth({ provider: "google", options: { redirectTo: <origin>/auth/callback, scopes: "openid email profile" } })` (identity scopes only).
- Produces: `GET /auth/callback?code&next` → `exchangeCodeForSession(code)`; success → redirect `safeNextPath(next)`; missing code or error → redirect `/sign-in?error=link_expired`. `POST /auth/sign-out` → `signOut()`, redirect `/sign-in`.

Sign-in page copy (from the prototype's voice): heading "Sign in to Orbit"; Google button "Continue with Google"; email field label "Email"; button "Email me a sign-in link"; after sending: "Check your email. The link signs you in on this device."; `error=link_expired`: "That link has expired. Send a new one."; `deleted=1`: "Your account and all its data are deleted."

- [ ] **Step 1: Unit tests:**
  - `csp.test.ts`: nonce appears in `script-src`; no `'unsafe-inline'` in `script-src` when `dev: false`; `connect-src` contains the Supabase URL; `frame-ancestors 'none'` present.
  - `safe-next.test.ts`: `"/week"` → `"/week"`; `null` → `"/"`; `"//evil.com"` → `"/"`; `"/\\evil.com"` → `"/"`; `"https://evil.com"` → `"/"`; `"/settings/privacy?x=1"` kept.
  - `auth-callback.test.ts` (mock `@/infrastructure/supabase/server`): no `code` → 307 to `/sign-in?error=link_expired`; exchange error → same; success with `next=//evil.com` → 307 to `/`.
- [ ] **Step 2: Run** `pnpm test tests/unit/infrastructure tests/unit/app`. Expected: FAIL.
- [ ] **Step 3: Implement** the files above; the root layout reads the nonce with `(await headers()).get("x-nonce")` only where Next needs it (Next applies it to its own scripts automatically).
- [ ] **Step 4: Run** `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(auth): magic link and Google sign-in, session proxy, nonce CSP`.

### Task 8: Prototype look and the app shell

**Files:**
- Create: `src/app/fonts/GeneralSans-Variable.woff2` (download "General Sans" from fontshare.com; keep its license file as `src/app/fonts/LICENSE.txt`), `src/components/brand/orbit-mark.tsx` (replace), `src/components/layout/top-bar.tsx`, `src/components/layout/tab-nav.tsx` (client), `src/components/layout/account-menu.tsx` (client), `src/components/layout/add-bar.tsx` (client), `src/components/layout/first-run.tsx` (client), `src/app/(app)/first-run-action.ts`
- Create pages: `src/app/(app)/page.tsx` (Today), `src/app/(app)/week/page.tsx`, `src/app/(app)/areas/page.tsx`, `src/app/(app)/inbox/page.tsx`, `src/app/(app)/me/page.tsx`
- Delete: `src/app/(app)/calendar`, `tasks`, `life`, `planner` pages; `src/components/layout/sidebar-nav.tsx`, `mobile-nav.tsx`, `app-shell.tsx`; their component tests
- Modify: `src/app/globals.css` (prototype tokens mapped onto the shadcn semantic variables: `--background: #f6f6f4`, `--card/--popover: #fff`, `--foreground: #1a1d24`, `--muted-foreground: #5f6470`, `--border/--input: #e4e4e0`, `--accent: #efefec`, `--destructive: #c8352b`, `--ring: #3563d9`, `--radius: 10px`, plus the area colors as `--area-*`), `src/app/layout.tsx` (General Sans via `next/font/local`, `themeColor #f6f6f4`), `src/app/(app)/layout.tsx`, `src/components/layout/navigation.ts`, `tests/unit/navigation.test.ts`
- Test: `tests/component/tab-nav.test.tsx`, `tests/component/account-menu.test.tsx`

**Interfaces:**
- Consumes: `getActor`, `getProfile`, `completeFirstRun` (Task 6/7).
- Produces: `PRIMARY_NAV` = Today `/` (lucide `CircleDot`), Week `/week` (`Columns3`), Areas `/areas` (`LayoutGrid`), Inbox `/inbox` (`Inbox`), Me `/me` (`User`); `isActivePath` unchanged.
- Produces: `(app)/layout.tsx` — `getActor()`; `null` → `redirect("/sign-in")`; loads the profile (inside `<Suspense>`), renders `TopBar`, `<main id="main">`, `AddBar`, and `<FirstRun status={profile.onboardingStatus} />`.
- Produces: `FirstRun` — when `status === "not_started"`, calls server action `runFirstRun(Intl.DateTimeFormat().resolvedOptions().timeZone)` once on mount, then `router.refresh()`.
- Produces: `AccountMenu({ displayName }: { displayName: string })` — avatar button `aria-haspopup="menu"`; items "Settings" (`/settings/account`), "Data and privacy" (`/settings/privacy`), "Sign out" (form POST `/auth/sign-out`).
- Produces: `AddBar` — the prototype's bottom bar (placeholder `Add something, like "gym sunday 10am 1h", or ask Orbit`, `/` focuses it, Add button). In Stage 1 submitting shows the toast "Adding arrives with tasks." and clears nothing. (Replaced in Stage 4.)

Layout matches the prototype at 1440, ≤1000 (Ask icon-only), ≤900 (unselected tabs icon-only), ≤760 (bottom tab bar, phone). Ask Orbit button is shown but disabled with tooltip "Ask Orbit arrives later.".

Empty pages (`EmptyState`, restyled): Today "Your day shows up here once your calendar is connected."; Week "Your week shows up here once your calendar is connected."; Areas lists the user's real life areas (name + color dot) — the first real data on screen; Inbox "Nothing waiting for a time."; Me "Your recap starts after your first week."

- [ ] **Step 1: Component tests:** `tab-nav.test.tsx`: renders 5 links in order Today, Week, Areas, Inbox, Me; the link for the current path has `aria-current="page"`; `/week/x` marks Week. `account-menu.test.tsx`: menu closed by default; clicking the avatar opens it with 3 items; Escape closes it and returns focus to the avatar. Update `navigation.test.ts` for the new routes.
- [ ] **Step 2: Run** `pnpm test tests/component tests/unit/navigation.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** tokens, font, mark (planet ring r=6.6, center r=2.4, moon r=2.3 at (14.7, 5.3) in a 20×20 viewBox, as in the prototype's `ORB`), shell, pages, first run.
- [ ] **Step 4: Run** `pnpm check`. Expected: PASS. Then `pnpm db:start && pnpm dev`, sign in with a magic link from Mailpit (`http://localhost:54324`), and compare `/` with `docs/design/prototype.html` at 1440 and 390 widths: same page background, header, tab style, add bar. Areas shows the 7 default areas.
- [ ] **Step 5: Commit** `feat(ui): prototype shell, tabs, account menu and first-run setup`.

### Task 9: Settings: account, export, delete account

**Files:**
- Create: `src/app/(app)/settings/[section]/page.tsx`, `src/app/(app)/settings/layout.tsx`, `src/app/(app)/settings/actions.ts`, `src/app/api/export/route.ts`, `src/modules/profile/application/account-use-cases.ts`, `src/modules/profile/application/account-deleter.ts` (port)
- Create: `src/infrastructure/db/account-deleter.ts`
- Delete: `src/app/(app)/settings/page.tsx` (reference placeholder)
- Test: `tests/unit/application/account.test.ts`, `tests/integration/account.test.ts`

**Interfaces:**
- Produces: sections `account` and `privacy` (any other `[section]` → `notFound()`); left list "Account", "Data and privacy" styled like the prototype's settings.
- Produces port `AccountDeleter { deleteUser(userId: UserId): Promise<void> }` (adapter uses `createAdminSupabase().auth.admin.deleteUser`).
- Produces use cases: `exportAccountData(actor, deps: { profiles, areas }, now: Instant): Promise<{ exportedAt: Instant; profile: UserProfile; lifeAreas: LifeArea[] }>`; `deleteAccount(actor, confirmation: unknown, deps: { deleter }): Promise<void>` — `confirmation` must equal `"delete"` (trimmed, case-insensitive) else `DomainError("validation_failed")`.
- Produces: `GET /api/export` → 401 JSON `{ error: "unauthenticated" }` without a session; else 200 `application/json` with `Content-Disposition: attachment; filename="orbit-export-<YYYY-MM-DD>.json"` and `Cache-Control: no-store`.
- Produces server actions: `saveAccount(formData)` → `updateProfile`; `confirmDeleteAccount(formData)` → `deleteAccount`, then `signOut()`, then `redirect("/sign-in?deleted=1")`.

Copy: Account: "Name", "Time zone" (select of `Intl.supportedValuesOf("timeZone")`), "Week starts on", "Time format", button "Save changes", toast "Saved". Privacy: "Export your data" / "Download everything Orbit stores about you as a JSON file." / button "Download"; "Delete your account" / "This deletes your account and everything in it. It can't be undone." / field "Type delete to confirm" / button "Delete account" (destructive).

- [ ] **Step 1: Unit tests** (`account.test.ts`): `deleteAccount requires typing delete` (`"yes"` → `validation_failed`, deleter not called); `deleteAccount deletes the actor, not an id from input` (deleter called with `actor.userId`); `exportAccountData returns only the actor's data` (fake repos hold two users; result has only actor's rows).
- [ ] **Step 2: Integration test** (`account.test.ts`): `after deletion the old session reads nothing` — user A's client still holds its access token; after admin delete, A's `select` on `profiles` and `life_areas` returns `[]` and `auth.getUser()` errors.
- [ ] **Step 3: Run** `pnpm test tests/unit/application/account.test.ts && pnpm test:integration`. Expected: FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run** `pnpm check && pnpm test:integration`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(settings): account settings, data export and account deletion`.

### Task 10: End-to-end tests, CI and docs

**Files:**
- Create: `tests/e2e/helpers/mailpit.ts`, `tests/e2e/auth.spec.ts`
- Modify: `tests/e2e/navigation.spec.ts`, `tests/e2e/accessibility.spec.ts`, `tests/e2e/security.spec.ts`, `playwright.config.ts` (web server `pnpm build && pnpm start` with local Supabase env), `.github/workflows/ci.yml`, `README.md`, `docs/ROADMAP.md`

**Interfaces:**
- Produces: `latestMagicLink(email: string): Promise<string>` — polls `http://127.0.0.1:54324/api/v1/messages` (up to 10 s) for the newest message to `email` and returns the first `/auth/v1/verify` link.

- [ ] **Step 1: `auth.spec.ts`:**
  - `signs in with a magic link and sees the shell` — request link for a random email, open it, land on `/`, see tabs Today…Me, then Areas lists "School".
  - `an expired link explains itself` — open `/auth/callback?code=bogus`; see "That link has expired. Send a new one."
  - `signed-out users are sent to sign in` — visit `/week` with no session → `/sign-in`.
  - `export downloads JSON` — signed in, Settings → Data and privacy → Download; the file parses and `profile.id` exists.
  - `deleting the account signs out everywhere` — two pages in one context; delete in page 1 → `/sign-in?deleted=1` with the deleted message; reload page 2 → `/sign-in`.
  Update the existing specs for the new routes; `accessibility.spec.ts` runs axe on `/sign-in`, `/`, `/settings/privacy` with no serious violations; `security.spec.ts` asserts the CSP header has a nonce and no `'unsafe-inline'` in `script-src`, and that `.next/static` contains neither `SUPABASE_SECRET_KEY` nor a value starting `sb_secret_`.
- [ ] **Step 2: Run** `pnpm db:start && pnpm test:e2e`. Expected: PASS (fix until it does).
- [ ] **Step 3: CI.** Add job `integration` (ubuntu, `supabase/setup-cli` pinned by commit SHA like the other actions, `supabase start`, export env from `supabase status -o env`, `pnpm test:integration`), and give the `e2e` job the same Supabase setup. Add a step that runs `pnpm db:types` and fails if `git diff --exit-code src/infrastructure/db/database.types.ts` shows changes.
- [ ] **Step 4: Docs.** README "Run it locally": `pnpm install`, `pnpm db:start`, copy env from `pnpm supabase status -o env` into `.env.local`, `pnpm dev`, sign in through Mailpit at `http://localhost:54324`; "Google sign-in" section: create an OAuth client (Web) in Google Cloud with redirect `http://127.0.0.1:54321/auth/v1/callback`, put its id/secret in `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID/SECRET`, restart Supabase. ROADMAP points to the spec's stages and marks Stage 1 done.
- [ ] **Step 5: Final verification**

Run: `pnpm check && pnpm test:integration && pnpm test:e2e && pnpm build`
Expected: all pass; build output shows no `NEXT_PUBLIC_` secret warning.
- [ ] **Step 6: Commit** `test: end-to-end auth flows, CI integration job, docs`.

**Manual step for the developer (not blocking the merge):** create the Google Cloud OAuth client (≈10 minutes, Claude walks through it) to turn on "Continue with Google". Until then, the button shows the error "Google sign-in isn't set up yet." (Supabase returns `provider is not enabled`; map it to that message in `sign-in-form.tsx`).
