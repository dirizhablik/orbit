# Architecture Decision Records

An ADR captures one significant decision: its context, the choice, and its consequences. Write one
when a decision is hard to reverse, affects security, cost, or product direction, or will make a
future engineer ask "why is it like this?".

## How to write one

1. Copy `0000-template.md` to `NNNN-short-title.md` using the next free number.
2. Fill in Context, Decision, Alternatives, and Consequences. Keep it to about a page.
3. Set the status to `Proposed`. Change it to `Accepted` when the PR merges.
4. Never rewrite an accepted ADR's decision. To change course, write a new ADR and mark the old
   one `Superseded by NNNN`.

## Index

| ADR                                                     | Title                                             | Status            |
| ------------------------------------------------------- | ------------------------------------------------- | ----------------- |
| [0001](./0001-modular-monolith-and-layering.md)         | Modular monolith with explicit layers             | Accepted          |
| [0002](./0002-technology-stack-and-versions.md)         | Technology stack and version choices              | Accepted          |
| [0003](./0003-supabase-postgres-auth-and-rls.md)        | Supabase Postgres, Auth, and RLS                  | Proposed (for M1) |
| [0004](./0004-time-and-calendar-semantics.md)           | Time and calendar semantics                       | Accepted          |
| [0005](./0005-proposals-separate-from-schedule.md)      | Planning proposals are separate from the schedule | Accepted          |
| [0006](./0006-dependency-and-supply-chain-policy.md)    | Dependency and supply-chain policy                | Accepted          |
| [0007](./0007-zod-schemas-as-domain-source-of-truth.md) | Zod schemas as the domain source of truth         | Accepted          |
