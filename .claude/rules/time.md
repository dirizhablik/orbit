---
paths:
  - "src/**"
  - "tests/**"
---

# Time semantics (correctness-critical)

- An **instant** (a point in time, stored UTC) and a **local date or time** (a calendar day, a wall-clock
  time in a zone) are different types. Never use one where the other is meant.
  A deadline "due Friday" is a local date plus the user's IANA zone, not midnight UTC.
- Zones are IANA names (`America/New_York`), never fixed offsets or abbreviations.
- Recurring events expand in the event's zone, so a 9:00 meeting stays 9:00 across DST.
- Tests that touch time must cover the DST transitions (spring-forward gap, fall-back overlap),
  the end of the month and year, and a user zone different from the server zone.
  Inject a fixed clock; never depend on the machine's zone or current time.
- Overlap checks use half-open intervals `[start, end)`.
- A **proposed** schedule change never mutates **approved** data until the user accepts it.
