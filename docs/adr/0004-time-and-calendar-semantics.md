# 0004. Time and calendar semantics

- **Status:** Accepted
- **Date:** 2026-10-29

## Context

Calendar bugs come from conflating concepts: an all-day event is not midnight-to-midnight UTC; a
weekly 9:00 meeting keeps local time across DST; "due Friday" is a date, not an instant. Google
Calendar and RFC 5545 encode these distinctions, and Orbit must preserve them through storage,
sync, and display.

## Decision

Defined in `src/modules/shared/domain/time.ts` and `zoned-time.ts`:

| Concept      | Representation                                            | Storage       |
| ------------ | --------------------------------------------------------- | ------------- |
| `Instant`    | ISO 8601 UTC string with `Z` (no offsets accepted)        | `timestamptz` |
| `LocalDate`  | `YYYY-MM-DD`                                              | `date`        |
| `LocalTime`  | `HH:MM`, always paired with a zone                        | `time`        |
| `TimeZoneId` | IANA name validated via `Intl`. **Never** a fixed offset. | `text`        |

- **Timed events** store `start`/`end` instants **and** the zone they were authored in, so
  recurrences expand on wall-clock time across DST.
- **All-day events** store `startDate`/`endDate` local dates with an **exclusive** end (RFC 5545 /
  Google convention). They are never converted to instants at rest. `eventInstantRange` resolves
  them in the _viewer's_ zone only for overlap computations.
- **Task deadlines** are either `instant` or `date + timeZone`.
- **Recurrence** is stored verbatim as RFC 5545 lines (`RRULE`, `EXDATE`, …) and expanded in the
  event's zone by infrastructure. Modified occurrences reference their series via
  `recurringEventId`.
- All ranges are half-open `[start, end)`. Touching ranges do not overlap.
- `localMidnightInstant(date, zone)` converts a local date to its first instant, correctly on DST
  days, including zones where midnight is skipped (the day then starts at 01:00).
- Domain functions never read the clock. Callers pass `now`.

## Alternatives considered

- **Temporal API:** the right long-term model, but not yet supported in every target browser, and
  a polyfill adds weight. Revisit when Temporal ships in all evergreen browsers. The branded types
  make migration mechanical.
- **date-fns-tz / Luxon:** not needed yet. `Intl` covers conversion. Revisit for recurrence
  expansion in M2 (an RRULE library will be evaluated then).
- **Store everything as UTC instants:** loses all-day and wall-clock semantics.

## Consequences

- Slightly more complex types (discriminated unions for timing and deadlines).
- Every time-related change needs DST and edge-case tests (see [TESTING.md](../TESTING.md)).
