# Orbit security review checklist

Mark each item ✅ pass, ❌ fail (with file:line), or n/a.

## Authentication & sessions

- [ ] The session is verified server-side on each request. Use Supabase `getUser()` /
      claims verification, not an unverified `getSession()` payload.
- [ ] Session cookies are `HttpOnly`, `Secure`, and `SameSite=Lax` or stricter.
      Tokens are never kept in `localStorage`.
- [ ] Sign-out invalidates the server session. Auth errors are generic: no account
      enumeration.
- [ ] Proxy (`src/proxy.ts`), if present, only refreshes sessions and redirects. It is
      not the sole authorization control.

## Authorization (BOLA / IDOR)

- [ ] `Actor` comes only from the verified session.
- [ ] Every use case calls `requireOwned` / `canAccess`, or scopes queries by
      `ownerId`.
- [ ] Repository methods require `ownerId` (see
      `src/modules/tasks/application/task-repository.ts`).
- [ ] Non-owned records return `not_found` (404), not 403.
- [ ] Foreign keys supplied by clients (lifeAreaId, commitmentId, taskId) are verified
      to belong to the same owner.
- [ ] Batch endpoints authorize every element.

## Row-level security

- [ ] RLS is enabled on every table in exposed schemas. There are no
      `using (true)` policies on user data.
- [ ] Policies use `(select auth.uid()) = owner_id`. Insert and update policies have
      `with check`.
- [ ] `anon` has no grants on user tables.
- [ ] The secret or service-role key is used only in narrowly scoped server code, with
      an explicit owner filter.
- [ ] RLS tests in `tests/integration/` prove that user B cannot read or write user A's
      rows.

## Input handling & injection

- [ ] Zod parses every request body, query, params, server action argument, webhook,
      and provider response.
- [ ] No SQL string concatenation. Use parameterized queries or the Supabase query
      builder.
- [ ] Limits on string lengths, array sizes, and upload sizes and types.
- [ ] URLs from users are restricted to `http`/`https`.

## CSRF

- [ ] Server actions rely on Next.js origin checks. Do not disable them, and set
      `serverActions.allowedOrigins` narrowly if needed.
- [ ] Mutating route handlers reject cross-site requests: check `Origin`, require a
      non-simple content type, and set SameSite cookies.
- [ ] No state change on `GET`.

## XSS & content

- [ ] No `dangerouslySetInnerHTML` with user or provider content. If HTML is
      unavoidable, sanitize it.
- [ ] CSP in `next.config.ts` is not loosened without an ADR. The move to a
      nonce-based CSP is tracked in `docs/THREAT_MODEL.md`.
- [ ] Imported calendar text (titles, descriptions, locations) is rendered as text.

## OAuth & Google Calendar

- [ ] Authorization-code flow with PKCE and a random `state` bound to the session,
      single-use and short-lived.
- [ ] Redirect URIs are exact-match per environment, with no open redirects in
      `next`/`returnTo` parameters.
- [ ] V1 scopes are limited to `GOOGLE_CALENDAR_V1_SCOPES` (read-only). Write scopes
      require an ADR.
- [ ] Refresh tokens are encrypted at rest in a server-only table or column.
      They never appear in `CalendarConnection`, the client payload, or logs.
- [ ] Revocation and disconnect delete the tokens, and sync handles `invalid_grant`
      by setting `needs_reauth`.
- [ ] Sync is idempotent: upsert by (connection, external id), etag/syncToken
      handling, and the 410 → full resync path.

## Secrets & configuration

- [ ] No secrets under `NEXT_PUBLIC_*`. `findLeakedPublicSecrets` covers new names.
- [ ] New variables are added to `env-schema.ts` and `.env.example` (fake values) and
      documented in `docs/OPERATIONS.md`.
- [ ] Development, staging, and production use separate projects and credentials.

## Logging & telemetry

- [ ] Events use stable names, and fields are ids and metadata only.
- [ ] New field names that carry content are covered by the `redact` patterns.
- [ ] Error boundaries show only the digest. Server errors never echo input.

## Abuse & availability

- [ ] Rate limits on auth, capture, sync, and export endpoints.
- [ ] Provider calls have timeouts, bounded retries with backoff, and respect
      `Retry-After`.
- [ ] Expensive work is bounded: pagination and maximum ranges.

## Data lifecycle

- [ ] Account deletion cascades through `owner_id` and revokes provider tokens.
- [ ] Export includes all user-owned entities. Retention matches `docs/SECURITY.md`.

## Dependencies

- [ ] New packages are justified, maintained, and have no unexpected install scripts
      (`onlyBuiltDependencies`).
- [ ] The minimum release age is respected. The lockfile is updated with `pnpm`.
