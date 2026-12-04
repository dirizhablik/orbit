# Privacy and security (always on)

Orbit stores sensitive personal data: schedules, relationships, goals, documents.

- Every user-owned record has an owner. Authorization is checked in the application layer
  *and* enforced by Postgres RLS (`TO authenticated` plus an ownership predicate, and `WITH CHECK` on updates).
- Never log or send to telemetry (Sentry, analytics) personal content: titles, notes, attendees, emails.
  Log IDs and error codes only.
- Secrets live in env vars and never under `NEXT_PUBLIC_`. The Supabase service-role key is server-only.
- OAuth (Google Calendar): request the least scopes, store tokens server-side, support revoking them.
- Deleting an account deletes or anonymizes all of its data. Design every table with that in mind.
- Only defensive security work in this repo. No exploit tooling.
