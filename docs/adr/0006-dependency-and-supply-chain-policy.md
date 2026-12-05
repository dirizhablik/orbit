# 0006. Dependency and supply-chain policy

- **Status:** Accepted
- **Date:** 2026-10-29

## Context

npm supply-chain attacks (hijacked maintainer accounts, malicious install scripts, typosquats)
usually get detected within days of publication. Orbit handles sensitive data and long-lived
OAuth tokens, so a compromised dependency is a high-impact risk.

## Decision

- **Minimum release age:** `pnpm-workspace.yaml` sets `minimumReleaseAge: 10080` (7 days). pnpm
  refuses to resolve versions younger than that.
- **No install scripts by default:** `onlyBuiltDependencies: []`. Native builds such as `sharp`
  and `unrs-resolver` are listed under `ignoredBuiltDependencies`. Allowing any package requires
  review.
- **Reproducible installs:** committed `pnpm-lock.yaml`, `packageManager` pinned, and CI uses
  `pnpm install --frozen-lockfile`.
- **GitHub Actions pinned to commit SHAs**, with the version in a trailing comment.
  Workflows default to `permissions: contents: read`.
- **Automated checks in CI:** `pnpm audit --prod --audit-level=high` (blocking),
  `actions/dependency-review-action` on pull requests, and CodeQL analysis.
- **Dependabot:** weekly, grouped updates for npm and GitHub Actions, with a 7-day cooldown
  matching the release-age policy.
- **Adding a dependency:** justify it in the PR. Check maintainers, age, download history,
  install scripts, and transitive size. Prefer established packages over new ones (for example,
  shadcn's brand-new `cn` package was replaced by `clsx` + `tailwind-merge`). Avoid dependencies
  for trivial code.

## Alternatives considered

- **Renovate:** more configurable, but Dependabot needs no extra app installation and now supports
  cooldowns.
- **Vendoring:** too heavy for this project.

## Consequences

- Urgent security patches younger than 7 days need a deliberate, documented exception
  (`pnpm add pkg@x.y.z` with the policy temporarily overridden in the PR).
- A small lag behind the newest releases.
