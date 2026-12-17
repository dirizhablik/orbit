import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  AI_DAILY_CAP,
  ask,
  askChips,
  assistantContext,
  type AskDeps,
} from "@/modules/assistant/application";
import type { LanguageModel } from "@/modules/assistant/application/ports";
import type { AssistantContext, AssistantRequest } from "@/modules/assistant/domain";
import type { SuggestionLogRow } from "@/modules/basics/application";
import { DEFAULT_ROUTINE } from "@/modules/basics/domain";
import { createEvent } from "@/modules/events/application/edit-events";
import { wallTimeToInstant, type CalendarDay } from "@/modules/events/domain";
import type { CalendarItem } from "@/modules/events/domain/calendar";
import type { LifeArea, Person } from "@/modules/life-areas/domain";
import type { Actor } from "@/modules/shared/application";
import {
  DomainError,
  type EventId,
  type Instant,
  type LifeAreaId,
  type LocalDate,
  type PersonId,
  type TimeZoneId,
} from "@/modules/shared/domain";
import {
  FakeBasicsRepository,
  FakeChecklistRepository,
  FakeHabitRepository,
  FakePeopleRepository,
  FakePlaceRepository,
  FakeProfileRepository,
  FakeTaskRepository,
  newProfile,
  USER_ID,
} from "./fakes";
import { makeIntegrationDeps } from "./integrations-fakes";

const actor: Actor = { kind: "user", userId: USER_ID };
const NY = "America/New_York" as TimeZoneId;
const GYM = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as LifeAreaId;
const FRIENDS = "cccccccc-cccc-4ccc-8ccc-cccccccccccc" as LifeAreaId;
const OLD = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" as LifeAreaId;
const LONG_AGO = "2026-01-01T00:00:00Z" as Instant;
const d = (s: string) => s as LocalDate;
const at = (date: string, time: string): Instant => {
  const [h = 0, m = 0] = time.split(":").map(Number);
  return wallTimeToInstant(d(date), h * 60 + m, NY);
};

// Wednesday 2026-12-09, 2:05pm in New York.
const NOW = at("2026-12-09", "14:05");
const TODAY = d("2026-12-09");

const area = (id: LifeAreaId, name: string, archived = false): LifeArea =>
  ({
    id,
    name,
    kind: "custom",
    color: "#2e9e6a",
    weight: 1,
    archivedAt: archived ? LONG_AGO : null,
  }) as unknown as LifeArea;
const AREAS = [area(GYM, "Gym"), area(FRIENDS, "Friends"), area(OLD, "Old job", true)];
const PRIYA: Person = {
  id: "eeeeeeee-eeee-4eee-8eee-000000000001" as PersonId,
  lifeAreaId: FRIENDS,
  name: "Priya" as Person["name"],
  everyDays: 14,
  lastSeenOn: null,
  createdAt: LONG_AGO,
};

let n = 0;
function item(title: string, date: string, from: string, to: string, endDate = date): CalendarItem {
  const id = `ffffffff-ffff-4fff-8fff-${String(++n).padStart(12, "0")}` as EventId;
  return {
    key: `event:${id}`,
    kind: "event",
    title,
    timing: { kind: "timed", start: at(date, from), end: at(endDate, to) },
    lifeAreaId: null,
    alsoLifeAreaId: null,
    areaGuess: null,
    origin: null,
    sourceColor: null,
    location: null,
    notes: null,
    meetingLink: null,
    busy: true,
    ref: { kind: "event", id },
    repeat: null,
    rule: null,
    firstOfSeries: false,
    overdue: false,
    task: null,
  };
}
const dayOf = (date: string, timed: CalendarItem[]): CalendarDay => ({
  date: d(date),
  allDay: [],
  timed,
  due: [],
});

const PARTY = item("Jordan's party", "2026-12-12", "21:00", "23:00");
const DENTIST = item("Dentist with Priya", "2026-12-10", "09:00", "10:00");

const context = (over: Partial<AssistantContext> = {}): AssistantContext => ({
  now: NOW,
  zone: NY,
  timeFormat: "12h",
  weekStartsOn: "monday",
  days: [dayOf("2026-12-10", [DENTIST]), dayOf("2026-12-12", [PARTY])],
  busy: [],
  pastBusy: [],
  basics: { routine: DEFAULT_ROUTINE, places: [], walks: [], overrides: [], sleepOverrides: [] },
  tasks: [],
  slipping: [],
  people: [PRIYA],
  habits: [],
  areas: AREAS,
  me: { lead: "Nothing on your calendar this week yet.", bars: [], goals: [] },
  activityAreaId: null,
  ...over,
});

const aiRequest = (over: Partial<AssistantRequest> = {}): AssistantRequest => ({
  intent: "week_recap",
  when: null,
  mood: null,
  activity: null,
  timesPerWeek: null,
  minutes: null,
  eventRef: null,
  ...over,
});

function setup(
  opts: { askOrbitAi?: boolean; ai?: AssistantRequest | null; ctx?: AssistantContext } = {},
) {
  const base = makeIntegrationDeps();
  const logged: SuggestionLogRow[] = [];
  const basics = new FakeBasicsRepository();
  basics.log = {
    add: async (_u, row) => void logged.push(row),
    listAll: async () => logged,
    listSince: async (_u, since) => logged.filter((r) => r.date >= since),
  };
  const parseRequest = vi.fn<LanguageModel["parseRequest"]>(async () => opts.ai ?? null);
  const deps: AskDeps = {
    embedder: base.embedder,
    examples: base.examples,
    areas: base.areas,
    people: base.people,
    warn: base.warn,
    profiles: new FakeProfileRepository(
      newProfile({ timeZone: NY, preferences: { askOrbitAi: opts.askOrbitAi ?? false } as never }),
    ),
    basics,
    model: { parseRequest },
    context: async () => opts.ctx ?? context(),
  };
  return { deps, base, logged, parseRequest };
}
const UNKNOWN = ["I can't answer that yet. Try one of these:"];
const aiRow = (date = TODAY): SuggestionLogRow => ({
  kind: "ask",
  lifeAreaId: null,
  weekday: 3,
  hour: 9,
  date,
  outcome: "ai",
});

describe("ask: rules first, then the AI behind the switch", () => {
  it("a question the rules read never reaches the AI, and logs `rules` with no text", async () => {
    const { deps, logged, parseRequest } = setup({ askOrbitAi: true });
    const answer = await ask(actor, { question: "Plan my day" }, deps, NOW);
    expect(answer.intent).toBe("plan_day");
    expect(parseRequest).not.toHaveBeenCalled();
    // Wednesday 2pm in New York, though it is 7pm in UTC.
    expect(logged).toEqual([
      { kind: "ask", lifeAreaId: null, weekday: 3, hour: 14, date: TODAY, outcome: "rules" },
    ]);
  });

  it("with the switch off, a question the rules can't read gets the unknown answer", async () => {
    const { deps, logged, parseRequest } = setup({ askOrbitAi: false, ai: aiRequest() });
    const answer = await ask(actor, { question: "Am I overdoing it?" }, deps, NOW);
    expect(parseRequest).not.toHaveBeenCalled();
    expect(answer).toEqual({
      intent: null,
      lines: UNKNOWN,
      actions: [],
      misfits: [],
      picker: null,
    });
    expect(logged.map((r) => r.outcome)).toEqual(["rules"]);
  });

  it("without AI on the server, the same", async () => {
    const { deps } = setup({ askOrbitAi: true });
    const answer = await ask(
      actor,
      { question: "Am I overdoing it?" },
      { ...deps, model: null },
      NOW,
    );
    expect(answer.lines).toEqual(UNKNOWN);
  });

  it("with the switch on, asks the AI once, sending only the question, date, time, zone and area names", async () => {
    const { deps, logged, parseRequest } = setup({ askOrbitAi: true, ai: aiRequest() });
    const answer = await ask(actor, { question: "Am I overdoing it?" }, deps, NOW);
    expect(parseRequest).toHaveBeenCalledTimes(1);
    expect(parseRequest).toHaveBeenCalledWith("Am I overdoing it?", {
      today: TODAY,
      weekday: "Wednesday",
      time: "14:05",
      zone: NY,
      areaNames: ["Gym", "Friends"], // not the archived one
    });
    // The context holds a real event title and a person's name; neither goes out.
    const sent = JSON.stringify(parseRequest.mock.calls);
    expect(sent).not.toContain("Dentist");
    expect(sent).not.toContain("Priya");
    expect(sent).not.toContain("Jordan");
    expect(answer.intent).toBe("week_recap");
    expect(answer.actions).toEqual([{ label: "Open Me", kind: "open", href: "/me" }]);
    expect(logged.map((r) => r.outcome)).toEqual(["ai"]);
  });

  it("an AI reply of null, or a past day outside the week recap, gets the unknown answer", async () => {
    const { deps, logged } = setup({ askOrbitAi: true, ai: null });
    expect((await ask(actor, { question: "hmm?" }, deps, NOW)).lines).toEqual(UNKNOWN);
    const past = aiRequest({ intent: "plan_day", when: { day: d("2026-12-08"), minute: null } });
    const late = setup({ askOrbitAi: true, ai: past });
    expect((await ask(actor, { question: "hmm?" }, late.deps, NOW)).lines).toEqual(UNKNOWN);
    // A call was made each time: both count toward the cap.
    expect([...logged, ...late.logged].map((r) => r.outcome)).toEqual(["ai", "ai"]);
  });

  it("a failed log write still answers, and warns with the code only", async () => {
    const { deps } = setup();
    deps.basics.log.add = async () => {
      throw new DomainError("storage_failed", "suggestion_log write failed: 08006");
    };
    const answer = await ask(actor, { question: "Plan my day" }, deps, NOW);
    expect(answer.intent).toBe("plan_day");
    expect(deps.warn).toHaveBeenCalledWith("assistant.log_failed", { code: "storage_failed" });
  });

  it("a thrown AI call is a null reply", async () => {
    const { deps, parseRequest } = setup({ askOrbitAi: true });
    parseRequest.mockRejectedValueOnce(new Error("boom"));
    expect((await ask(actor, { question: "hmm?" }, deps, NOW)).lines).toEqual(UNKNOWN);
  });

  it(`stops calling the AI after ${AI_DAILY_CAP} calls today; yesterday's don't count`, async () => {
    const { deps, logged, parseRequest } = setup({ askOrbitAi: true, ai: aiRequest() });
    logged.push(...Array.from({ length: 10 }, () => aiRow(d("2026-12-08"))));
    logged.push(...Array.from({ length: AI_DAILY_CAP - 1 }, () => aiRow()));
    logged.push({ ...aiRow(), outcome: "rules" });
    await ask(actor, { question: "hmm?" }, deps, NOW); // the 50th today
    expect(parseRequest).toHaveBeenCalledTimes(1);
    const answer = await ask(actor, { question: "hmm?" }, deps, NOW); // the 51st
    expect(parseRequest).toHaveBeenCalledTimes(1);
    expect(answer.lines).toEqual(UNKNOWN);
    expect(logged.at(-1)?.outcome).toBe("rules");
  });

  it("refuses a missing or overlong question", async () => {
    const { deps } = setup();
    for (const input of [{}, { question: "  " }, { question: "x".repeat(501) }, null]) {
      await expect(ask(actor, input, deps, NOW)).rejects.toThrow(DomainError);
    }
  });
});

describe("ask: each intent goes to its planner", () => {
  it("free time: the picker, with the asked mood", async () => {
    const { deps } = setup();
    const answer = await ask(actor, { question: "What should I do? I'm tired" }, deps, NOW);
    expect(answer.intent).toBe("free_time");
    expect(answer.picker?.mood).toBe("low");
  });

  it('"What should I do … I want to go out" asks for social ideas, not about an event', async () => {
    const { deps } = setup();
    const answer = await ask(
      actor,
      { question: "What should I do tonight? I want to go out" },
      deps,
      NOW,
    );
    expect(answer.intent).toBe("free_time");
    expect(answer.picker?.mood).toBe("social");
  });

  it("the picker's slot and mood re-ask free time without reading the question again", async () => {
    const { deps, parseRequest } = setup({ askOrbitAi: true, ai: aiRequest() });
    const slotStart = at("2026-12-10", "18:00");
    const answer = await ask(
      actor,
      { question: "anything?", picker: { slotStart, mood: "focus" } },
      deps,
      NOW,
    );
    expect(parseRequest).not.toHaveBeenCalled();
    expect(answer.intent).toBe("free_time");
    expect(answer.picker?.mood).toBe("focus");
    expect(answer.picker?.slot?.start).toBe(slotStart);
  });

  it("should I: matches the event by its words, on the day asked about", async () => {
    const { deps } = setup();
    const answer = await ask(actor, { question: "Can I go to Jordan's party?" }, deps, NOW);
    expect(answer.intent).toBe("should_i");
    expect(answer.lines[0]).toBe("You can.");
  });

  it("should I: with no shared word, the local embedder picks the event; titles stay local", async () => {
    const { deps, base } = setup({ askOrbitAi: true });
    base.embedder.vectors.set("the gathering", [1, 0, 0]);
    base.embedder.vectors.set("Jordan's party", [0.9, 0.1, 0]);
    base.embedder.vectors.set("Dentist with Priya", [0, 1, 0]);
    const answer = await ask(actor, { question: "Should I skip the gathering?" }, deps, NOW);
    expect(answer.lines[0]).toBe("You can.");
    expect(base.embedder.calls[0]).toEqual([
      "the gathering",
      "Dentist with Priya",
      "Jordan's party",
    ]);
  });

  it("should I: the embedder down leaves word overlap only, and logs the code", async () => {
    const { deps, base } = setup();
    base.embedder.down = true;
    const answer = await ask(actor, { question: "Should I skip the gathering?" }, deps, NOW);
    expect(answer.lines).toEqual([
      `I can't find "the gathering" on your calendar. Which event do you mean?`,
    ]);
    expect(base.warn).toHaveBeenCalledWith("assistant.embedder_unavailable", {
      code: "unavailable",
    });
  });

  it("could I start: guesses the activity's area locally for Make it a habit", async () => {
    const { deps, base } = setup();
    await base.areas.insertMany(
      USER_ID,
      [{ name: "Gym", kind: "fitness", color: "#2e9e6a" }] as never,
      NOW,
    );
    const gym = (await base.areas.list(USER_ID))[0]!;
    base.embedder.vectors.set("bouldering", [1, 0, 0]);
    base.embedder.vectors.set("Gym", [0.95, 0.05, 0]);
    const answer = await ask(
      actor,
      { question: "Could I start bouldering twice a week?" },
      deps,
      NOW,
    );
    expect(answer.intent).toBe("fit_new");
    const habit = answer.actions.find((a) => a.kind === "create_habit");
    expect(habit).toMatchObject({ label: "Make it a habit", lifeAreaId: gym.id, timesPerWeek: 2 });
  });

  it("plan my day and the week recap", async () => {
    const { deps } = setup();
    expect((await ask(actor, { question: "Plan tomorrow" }, deps, NOW)).intent).toBe("plan_day");
    const recap = await ask(actor, { question: "How is my week going?" }, deps, NOW);
    expect(recap.intent).toBe("week_recap");
    expect(recap.actions.map((a) => a.label)).toEqual(["Open Me"]);
  });
});

describe("askChips", () => {
  const chips = (days: CalendarDay[], over: Partial<AssistantContext> = {}) =>
    askChips(context({ days, ...over }));

  it("offers the party chip for the next event in 7 days whose title names one of your people", () => {
    expect(chips([dayOf("2026-12-10", [DENTIST]), dayOf("2026-12-12", [PARTY])])).toEqual([
      "What should I do with my free time?",
      "Plan my day",
      "How is my week going?",
      "Can I go to Dentist with Priya?",
      "Could I start something new?",
    ]);
  });

  it("or whose area is one of your people's areas", () => {
    const party = { ...PARTY, lifeAreaId: FRIENDS };
    expect(chips([dayOf("2026-12-12", [party])])).toContain("Can I go to Jordan's party?");
    const also = { ...PARTY, alsoLifeAreaId: FRIENDS };
    expect(chips([dayOf("2026-12-12", [also])])).toContain("Can I go to Jordan's party?");
  });

  it("leaves it out without such an event, for a past one, or one more than 7 days out", () => {
    const none = chips([dayOf("2026-12-12", [PARTY])]);
    expect(none).toHaveLength(4);
    expect(none.some((c) => c.startsWith("Can I go"))).toBe(false);
    const earlier = item("Lunch with Priya", "2026-12-09", "12:00", "13:00");
    expect(chips([dayOf("2026-12-09", [earlier])])).toHaveLength(4);
    const later = item("Priya's birthday", "2026-12-16", "19:00", "21:00");
    expect(chips([dayOf("2026-12-16", [later])])).toHaveLength(4);
  });
});

describe("assistantContext", () => {
  it("reads 28 days ahead and 42 behind, with meals as busy, in the profile zone", async () => {
    const base = makeIntegrationDeps();
    const profiles = new FakeProfileRepository(
      newProfile({
        timeZone: NY,
        preferences: { weekStartsOn: "sunday", timeFormat: "24h" } as never,
      }),
    );
    const deps = {
      ...base,
      profiles,
      basics: new FakeBasicsRepository(),
      places: new FakePlaceRepository(),
      habits: new FakeHabitRepository(),
      people: new FakePeopleRepository(),
      checklist: new FakeChecklistRepository(),
      tasks: new FakeTaskRepository(),
      hidden: { list: async () => [], add: async () => {}, listAll: async () => [] },
    };
    const event = async (title: string, date: string) =>
      createEvent(
        actor,
        {
          title,
          timing: { kind: "timed", start: at(date, "16:00"), end: at(date, "17:00") },
          lifeAreaId: null,
          location: null,
          meetingLink: null,
          notes: null,
          busy: true,
        },
        deps,
      );
    await event("Far ahead", "2027-01-05"); // today + 27
    await event("Too far", "2027-01-06"); // today + 28
    await event("Long ago", "2026-10-28"); // today - 42
    await event("Too long ago", "2026-10-27"); // today - 43

    const ctx = await assistantContext(actor, NOW, deps);
    expect(ctx.zone).toBe(NY);
    expect(ctx.timeFormat).toBe("24h");
    expect(ctx.weekStartsOn).toBe("sunday");
    expect(ctx.days.map((day) => day.date)).toEqual([
      "2026-12-09",
      "2026-12-10",
      "2026-12-11",
      "2026-12-12",
      "2026-12-13",
      "2026-12-14",
      "2026-12-15",
      "2026-12-16",
    ]);
    const has = (ranges: { start: Instant }[], date: string, time: string) =>
      ranges.some((r) => r.start === at(date, time));
    expect(has(ctx.busy, "2027-01-05", "16:00")).toBe(true);
    expect(has(ctx.busy, "2027-01-06", "16:00")).toBe(false);
    expect(has(ctx.pastBusy, "2026-10-28", "16:00")).toBe(true);
    expect(has(ctx.pastBusy, "2026-10-27", "16:00")).toBe(false);
    // The routine's meals are busy too, ahead and behind (lunch at 12:30 by default).
    expect(has(ctx.busy, "2027-01-05", "12:30")).toBe(true);
    expect(has(ctx.pastBusy, "2026-10-28", "12:30")).toBe(true);
    // Only yesterday's night, which starts at today's midnight, reaches past it.
    expect(
      ctx.pastBusy.filter((r) => Date.parse(r.start) >= Date.parse(at(TODAY, "00:00"))),
    ).toEqual([{ start: at(TODAY, "00:00"), end: at(TODAY, "08:00") }]);
  });
});

beforeEach(() => {
  n = 100;
});
