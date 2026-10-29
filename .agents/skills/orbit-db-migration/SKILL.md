---
name: orbit-db-migration
description: Design and write Orbit Postgres/Supabase schema changes, including tables, columns, constraints, indexes, row-level security policies, migration files in supabase/migrations, verification, and rollback planning. Use whenever a change creates or alters database objects or RLS. Not for application-only changes with no schema impact, and never for applying changes directly to a hosted database.
---

# orbit-db-migration

## Purpose

Make schema changes safe, owner-scoped, reviewable, and reversible. Postgres with RLS is
the second, independent authorization control behind application checks.

## When to use

- A new entity or field from `docs/DATA_MODEL.md` needs persistence.
- Policies, grants, indexes, constraints, or triggers change.

## When not to use

- Domain-only changes with no new persisted field.
- Manual hotfixes on a hosted database. Those go through `docs/OPERATIONS.md`
  incident procedures.

## Procedure

1. **Design.**
   - Map the domain schema in `src/modules/<m>/domain` to columns.
   - Record nullability, enums or check constraints, foreign keys and `on delete`
     behavior, and uniqueness.
   - Times:
     - Instants are `timestamptz`.
     - All-day values are `date`, with an exclusive end.
     - Zones are `text` validated in the app as IANA.
     - Recurrence is `text[]`.
   - Update `docs/DATA_MODEL.md` first.
2. **Ownership.**
   - Every user-owned table has
     `owner_id uuid not null references auth.users(id) on delete cascade`.
   - Child rows must match the parent's owner. Enforce this with composite foreign
     keys `(owner_id, parent_id)` or check it in a trigger.
3. **Write the migration.**
   - Create it with `pnpm exec supabase migration new <snake_case_name>`, or create
     `supabase/migrations/<UTC timestamp>_<name>.sql` by hand. The Supabase CLI becomes
     a pinned dev dependency in milestone M1; until then, stop and say so rather than
     installing it ad hoc.
   - Follow `references/migration-template.md`.
   - Make it one logical change, safe to re-run against a fresh database.
4. **RLS.**
   - Enable RLS on every new table.
   - Add separate `select`/`insert`/`update`/`delete` policies `to authenticated`
     using `(select auth.uid()) = owner_id`, with `with check` on insert and update.
   - Revoke `anon`.
   - Never add a `using (true)` policy on user data.
5. **Indexes.** Lead indexes with `owner_id` to match the access pattern. Add partial
   indexes for hot filters such as open tasks.
6. **Expand/contract.**
   - Breaking changes ship in steps: add the new column, backfill, switch reads,
     then drop the old one in a later release.
   - Never rename or drop a column in the same deploy as the code that stops using it.
7. **Rollback plan.** Write down the forward-fix or down steps, plus any data-loss
   implications, in the PR. Destructive steps need a verified backup
   (`docs/OPERATIONS.md`).
8. **Types.** Regenerate database types if the project uses them. Map rows to domain
   schemas in the infrastructure adapter, parsing with Zod.
9. **Test.**
   - Run `pnpm exec supabase db reset` locally. This requires Docker.
   - Add integration tests in `tests/integration/` covering
     `references/rls-test-checklist.md`.
10. **Security pass.** Run `orbit-security-review` for new policies, grants, functions,
    or `security definer` code.

## Expected output

```
Migration: supabase/migrations/<file>.sql
Objects: <tables/columns/indexes/policies>
Ownership & RLS: <policies per command; anon revoked>
Constraints: <checks/FKs/uniques>
Compatibility: <expand/contract step; safe with current code? yes/no>
Rollback: <steps; data-loss risk>
Verification: <db reset result; integration tests run + results>
Docs: DATA_MODEL.md updated (y/n), ADR (if any)
```

## Verification

- `supabase db reset` applies all migrations cleanly from zero.
- RLS integration tests pass, and they fail if a policy is removed.
- `pnpm check` and `pnpm build` pass.

## Boundaries & limitations

- Never run migrations against staging or production from an agent session.
  Deployment follows `orbit-release`.
- Never use the secret or service-role key to work around RLS in application code
  paths.
- If Docker or the Supabase CLI is unavailable, say so. Do not claim the migration was
  verified.
