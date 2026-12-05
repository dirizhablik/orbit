# Orbit edge-case catalogue

## Time & time zones

- The user's zone differs from the server's (UTC) and from the test runner's. Pin
  `TZ`-independent expectations.
- DST spring-forward: a nonexistent local time (for example 02:30 in `America/New_York`
  on the transition day).
- DST fall-back: an ambiguous local time that occurs twice. A 25-hour day.
- Zones whose DST transition happens at midnight, so local midnight does not exist
  (for example `America/Santiago` and historical `America/Havana`). The day starts at
  01:00.
- Half-hour and 45-minute offsets (`Asia/Kolkata`, `Asia/Kathmandu`), and zones east of
  UTC+12 (`Pacific/Kiritimati`).
- Week boundaries: the week starts on Monday or Sunday per preference, and ISO weeks
  wrap across years.
- Leap day (29 Feb), the 31st of short months, and month-end recurrences.
- Invalid IANA names and fixed offsets supplied as zones must be rejected.

## Calendar semantics

- All-day events use an exclusive end. A single-day event is `[d, d+1)`. A multi-day
  event spans its whole range. `end == start` is rejected.
- All-day events viewed from different zones keep the same date.
- Timed events crossing midnight, spanning DST changes, or lasting zero or negative
  time (rejected).
- Recurrence: RRULE with COUNT/UNTIL, EXDATE removals, modified single occurrences
  (`recurringEventId`), cancelled occurrences, and expansion in the event's own zone.
- Busy/free: `free` and `cancelled` events must not block time. `tentative` is
  configurable.
- Overlap is half-open, so back-to-back events do not conflict.

## Tasks & planning

- No deadline, a date-only deadline (resolved in the user's zone), an instant deadline,
  and a deadline in the past.
- No estimate, or spent ≥ estimate (remaining clamps to 0).
- Status transitions: invalid moves throw `invalid_transition`. `completedAt` is set
  and cleared consistently.
- Proposals: expired proposals cannot be approved, approval is required before apply,
  and re-applying is idempotent.
- Protected time (hard and soft) is never used for suggestions. Working windows that
  cross midnight.
- Overload: a day exactly at the limit vs. one minute over. Empty schedules.

## Authorization & data

- Cross-user access by guessed id returns `not_found`, for reads, updates, deletes,
  and child references.
- Unauthenticated requests are rejected. Stale sessions.
- Batch operations that mix owned and non-owned ids.
- Duplicate submissions and retries (double-click, network retry) cause no duplicates.
- Sync replays: the same external event id upserts. A 410 or expired sync token
  triggers a full resync.

## UI

- Empty, loading, error, and very long text states (200-character titles).
- Mobile width (375px), keyboard-only navigation, focus after dialogs close, and
  `aria-current` on the active nav item.
- Light and dark mode contrast. `prefers-reduced-motion`.
