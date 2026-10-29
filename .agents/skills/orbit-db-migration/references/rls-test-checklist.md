# RLS integration test checklist

Run against local Supabase (`supabase start`) with two test users, A and B, created
by the test setup. Never use real accounts.

For each new table:

- [ ] A can insert a row with `owner_id = A`.
- [ ] A **cannot** insert a row with `owner_id = B`, because the `with check` fails.
- [ ] A can select, update, and delete their own row.
- [ ] B selecting A's row returns zero rows. It is not an error, and nothing leaks.
- [ ] B updating or deleting A's row affects zero rows.
- [ ] A cannot change `owner_id` on their row to B.
- [ ] The anonymous (publishable key, no session) select, insert, update, and delete
      requests are all denied or return empty.
- [ ] Same-owner foreign keys: A cannot reference B's parent row (life area,
      commitment, or task).
- [ ] Cascade: deleting user A removes A's rows and leaves B's rows unaffected.
- [ ] Constraints: invalid enum values, lengths, and deadline shapes are rejected.
- [ ] Removing a policy makes at least one test fail. Spot-check this once per table.
