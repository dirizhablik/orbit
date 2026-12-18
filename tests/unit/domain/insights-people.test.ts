import { describe, expect, it } from "vitest";
import {
  nameMatches,
  personLastSeen,
  personOverdue,
  personPlanned,
  type Span,
} from "@/modules/insights/domain";
import type { Person } from "@/modules/life-areas/domain";
import type { Instant, LifeAreaId, LocalDate, PersonId, TimeZoneId } from "@/modules/shared/domain";

const UTC = "UTC" as TimeZoneId;
const TOKYO = "Asia/Tokyo" as TimeZoneId;
const d = (s: string) => s as LocalDate;
const person = (over: Partial<Person> = {}): Person => ({
  id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd" as PersonId,
  lifeAreaId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as LifeAreaId,
  name: "Al" as Person["name"],
  everyDays: 14,
  lastSeenOn: null,
  createdAt: "2026-11-01T00:00:00.000Z" as Instant,
  ...over,
});
const span = (title: string, date: string, hour = 10): Span => ({
  key: `${title}${date}`,
  title,
  lifeAreaId: null,
  alsoLifeAreaId: null,
  busy: true,
  kind: "event",
  start: `${date}T${hour}:00:00.000Z` as Instant,
  end: `${date}T${hour + 1}:00:00.000Z` as Instant,
  date: d(date),
});

describe("nameMatches", () => {
  it("matches whole words only, case-insensitively", () => {
    expect(nameMatches("Algebra", "Al")).toBe(false);
    expect(nameMatches("Lunch with Samuel", "Sam")).toBe(false);
    expect(nameMatches("Al's birthday", "Al")).toBe(true);
    expect(nameMatches("Dinner with al", "Al")).toBe(true);
    expect(nameMatches("Café Zoë", "Zoë")).toBe(true);
    expect(nameMatches("Zoëy", "Zoë")).toBe(false);
  });
  it("treats regex characters in a name literally", () => {
    expect(nameMatches("Call J. (dad)", "J.")).toBe(true);
    expect(nameMatches("Jx", "J.")).toBe(false);
  });
});

describe("personLastSeen", () => {
  it("is the later of lastSeenOn and the latest match", () => {
    const spans = [span("Coffee with Al", "2026-12-01"), span("Algebra", "2026-12-08")];
    expect(personLastSeen(person(), spans)).toBe("2026-12-01");
    expect(personLastSeen(person({ lastSeenOn: d("2026-12-05") }), spans)).toBe("2026-12-05");
    expect(personLastSeen(person({ lastSeenOn: d("2026-11-05") }), spans)).toBe("2026-12-01");
  });
  it("is null with no date at all", () => {
    expect(personLastSeen(person(), [span("Algebra", "2026-12-08")])).toBeNull();
  });
});

describe("personPlanned", () => {
  it("is the soonest upcoming match", () => {
    const later = span("Al", "2026-12-14");
    const sooner = span("Dinner with Al", "2026-12-12");
    expect(personPlanned(person(), [later, span("Algebra", "2026-12-11"), sooner])).toBe(sooner);
    expect(personPlanned(person(), [span("Algebra", "2026-12-11")])).toBeNull();
  });
});

describe("personOverdue", () => {
  const today = d("2026-12-10");
  it("is overdue past everyDays", () => {
    expect(personOverdue(person(), d("2026-11-20"), today, UTC)).toEqual({
      days: 20,
      never: false,
    });
    expect(personOverdue(person(), d("2026-11-26"), today, UTC)).toBeNull();
  });
  it("measures from createdAt when never seen", () => {
    expect(personOverdue(person(), null, today, UTC)).toEqual({ days: 39, never: true });
    expect(
      personOverdue(person({ createdAt: "2026-12-05T00:00:00.000Z" as Instant }), null, today, UTC),
    ).toBeNull();
  });
  it("reads createdAt as a date in the profile zone", () => {
    // 2026-11-25T20:00Z is Nov 26 in Tokyo, Nov 25 in UTC; everyDays 14
    const p = person({ createdAt: "2026-11-25T20:00:00.000Z" as Instant });
    const t = d("2026-12-10");
    expect(personOverdue(p, null, t, TOKYO)).toBeNull();
    expect(personOverdue(p, null, t, UTC)).toEqual({ days: 15, never: true });
  });
});
