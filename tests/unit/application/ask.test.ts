import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  AI_DAILY_CAP,
  ask,
  askChips,
  assistantContext,
  FREE_TIME_CHIP,
  savedOf,
  type AskDeps,
} from "@/modules/assistant/application";
import type { AskChatRepository, LanguageModel } from "@/modules/assistant/application/ports";
import {
  aiHistory,
  buildSnapshot,
  type AssistantContext,
  type ChatTurn,
  type SavedAnswer,
} from "@/modules/assistant/domain";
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
    alsoLifeAreaIds: [],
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
  windowDays: [],
  habitDoneThisWeek: {},
  activityAreaId: null,
  ...over,
});

const saved = (over: Partial<SavedAnswer> = {}): SavedAnswer => ({
  ai: true,
  lines: ["Mostly, after the dentist."],
  note: null,
  asks: false,
  plans: [{ name: null, cards: [], misfits: [] }],
  ...over,
});
const TURN_ID = "11111111-1111-4111-8111-111111111111";
/** A chat with the given turns (newest first, as the repository lists them); `fail` makes a call throw. */
function fakeChat(
  turns: ChatTurn[] = [],
  fail: Partial<Record<"list" | "add" | "update", true>> = {},
) {
  const boom = () => Promise.reject(new Error("db down"));
  return {
    list: vi.fn(async () => (fail.list ? boom() : turns)),
    add: vi.fn<AskChatRepository["add"]>(async () => (fail.add ? boom() : TURN_ID)),
    update: vi.fn(async () => (fail.update ? boom() : true)),
    clear: vi.fn(async () => undefined),
    listAll: vi.fn(async () => turns),
  } satisfies AskChatRepository;
}

function setup(
  opts: {
    askOrbitAi?: boolean;
    reply?: unknown;
    ctx?: AssistantContext;
    chat?: AskChatRepository;
  } = {},
) {
  const base = makeIntegrationDeps();
  const logged: SuggestionLogRow[] = [];
  const basics = new FakeBasicsRepository();
  basics.log = {
    add: async (_u, row) => void logged.push(row),
    listAll: async () => logged,
    listSince: async (_u, since) => logged.filter((r) => r.date >= since),
  };
  const converse = vi.fn<LanguageModel["converse"]>(async () => opts.reply ?? null);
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
    model: { converse },
    chat: opts.chat ?? fakeChat(),
    context: async () => opts.ctx ?? context(),
  };
  return { deps, base, logged, converse };
}
const UNKNOWN = ["I can't answer that yet. Try one of these:"];
const FALLBACK = "Orbit's AI didn't answer, so here's the built-in answer.";
const CAPPED = "You've used today's AI questions.";
const aiRow = (date = TODAY): SuggestionLogRow => ({
  kind: "ask",
  lifeAreaId: null,
  weekday: 3,
  hour: 9,
  date,
  outcome: "ai",
});
const reply = (over: Record<string, unknown> = {}) => ({
  message: "Tomorrow is open after 3.\n\nStudy then.",
  asks: false,
  proposals: [],
  ...over,
});
const addStudy = {
  kind: "add_event",
  title: "Study",
  start: "2026-12-10 15:00",
  end: "2026-12-10 16:00",
  area: null,
};

describe("ask: the AI first, behind the switch, then the rules", () => {
  it("with AI on, a question the rules could read still goes to the AI", async () => {
    const { deps, logged, converse } = setup({ askOrbitAi: true, reply: reply() });
    const { answer, log } = await ask(actor, { question: "Plan my day" }, deps, NOW);
    expect(converse).toHaveBeenCalledTimes(1);
    expect(answer).toEqual({
      intent: "ai",
      lines: ["Tomorrow is open after 3.", "Study then."],
      actions: [],
      misfits: [],
      plans: [],
      picker: null,
      note: null,
      asks: false,
    });
    expect(log).toEqual({
      outcome: "ai",
      plans: 1,
      proposals: { sent: 0, valid: 0, dropped: 0 },
      snapshot: { events: 0, tasks: 0 },
    });
    // Wednesday 2pm in New York, though it is 7pm in UTC; no text in the row.
    expect(logged).toEqual([
      { kind: "ask", lifeAreaId: null, weekday: 3, hour: 14, date: TODAY, outcome: "ai" },
    ]);
  });

  it("the model gets the question, the chat's history and the snapshot, and nothing else", async () => {
    const ctx = context({ windowDays: [dayOf("2026-12-10", [DENTIST])] });
    const turns: ChatTurn[] = [
      {
        id: TURN_ID,
        question: "Am I free tomorrow?",
        answer: saved(),
        createdAt: "2026-12-09T15:00:00Z" as Instant,
      },
    ];
    const chat = fakeChat(turns);
    const { deps, converse } = setup({ askOrbitAi: true, reply: reply(), ctx, chat });
    const { log } = await ask(actor, { question: "Then plan it" }, deps, NOW);
    expect(chat.list).toHaveBeenCalledWith(USER_ID, {
      limit: 10,
      since: "2026-12-02T19:05:00Z",
    });
    const sent = converse.mock.calls[0]![0];
    expect(Object.keys(sent).sort()).toEqual(["history", "question", "snapshot"]);
    expect(sent.question).toBe("Then plan it");
    expect(sent.history).toEqual(aiHistory(turns, NOW));
    expect(sent.history).toHaveLength(2);
    expect(sent.snapshot).toEqual(buildSnapshot(ctx).snapshot);
    expect(log.snapshot).toEqual({ events: 1, tasks: 0 });
  });

  it("history in the input, a 501-character question, and turnId without picker are refused", async () => {
    const { deps, converse } = setup({ askOrbitAi: true, reply: reply() });
    for (const input of [
      { question: "q", history: [{ who: "you", text: "hi" }] },
      { question: "x".repeat(501) },
      { question: "q", turnId: TURN_ID },
      { question: "q", picker: { slotStart: null, mood: "any" }, turnId: "nope" },
    ]) {
      await expect(ask(actor, input, deps, NOW)).rejects.toMatchObject({
        code: "validation_failed",
      });
    }
    expect(converse).not.toHaveBeenCalled();
  });

  it("a chat that can't be read still answers, with no history, and warns with the code only", async () => {
    const { deps, base, converse } = setup({
      askOrbitAi: true,
      reply: reply(),
      chat: fakeChat([], { list: true }),
    });
    const { answer } = await ask(actor, { question: "Hi" }, deps, NOW);
    expect(answer.intent).toBe("ai");
    expect(converse.mock.calls[0]![0].history).toEqual([]);
    expect(base.warn).toHaveBeenCalledWith("assistant.chat_read_failed", { code: "unexpected" });
  });

  it("saves the answer with createdAt now and returns its id", async () => {
    const chat = fakeChat();
    const { deps } = setup({ askOrbitAi: true, reply: reply(), chat });
    const { answer, turnId } = await ask(actor, { question: "Plan my day" }, deps, NOW);
    expect(turnId).toBe(TURN_ID);
    expect(chat.add).toHaveBeenCalledWith(USER_ID, {
      question: "Plan my day",
      answer: savedOf(answer),
      createdAt: NOW,
    });
    expect(savedOf(answer).ai).toBe(true);
  });

  it("a built-in answer is saved too, with ai false", async () => {
    const chat = fakeChat();
    const { deps } = setup({ chat });
    const { turnId } = await ask(actor, { question: "Plan my day" }, deps, NOW);
    expect(turnId).toBe(TURN_ID);
    expect(chat.add.mock.calls[0]![1].answer.ai).toBe(false);
  });

  it("a save that fails still answers, with turnId null, and warns with the code only", async () => {
    const { deps, base } = setup({
      askOrbitAi: true,
      reply: reply(),
      chat: fakeChat([], { add: true }),
    });
    const { answer, turnId } = await ask(actor, { question: "Hi" }, deps, NOW);
    expect(answer.intent).toBe("ai");
    expect(turnId).toBeNull();
    expect(base.warn).toHaveBeenCalledWith("assistant.chat_save_failed", { code: "unexpected" });
  });

  it("a picker with turnId updates that turn and never adds", async () => {
    const chat = fakeChat();
    const { deps } = setup({ chat });
    const input = {
      question: "Free time",
      picker: { slotStart: null, mood: "any" },
      turnId: TURN_ID,
    };
    const { turnId } = await ask(actor, input, deps, NOW);
    expect(turnId).toBe(TURN_ID);
    expect(chat.update).toHaveBeenCalledWith(
      USER_ID,
      TURN_ID,
      expect.objectContaining({ ai: false }),
    );
    expect(chat.add).not.toHaveBeenCalled();
    chat.update.mockResolvedValueOnce(false);
    expect((await ask(actor, input, deps, NOW)).turnId).toBeNull();
  });

  it("with the AI off, the chat is never read", async () => {
    const chat = fakeChat();
    const { deps } = setup({ askOrbitAi: false, chat });
    await ask(actor, { question: "Plan my day" }, deps, NOW);
    expect(chat.list).not.toHaveBeenCalled();
  });

  it("a card label of 400 characters is saved cut to 300", () => {
    const base = {
      lines: ["x"],
      misfits: [],
      picker: null,
      intent: "ai" as const,
      note: null,
      asks: false,
      plans: [],
    };
    const long = { kind: "open", href: "/me", label: "y".repeat(400) } as never;
    const out = savedOf({ ...base, actions: [long] });
    expect(out.plans[0]!.cards[0]!.label).toHaveLength(300);
  });

  it("a failed call gives the rules' answer with the fallback note and still counts", async () => {
    const { deps, logged, converse } = setup({ askOrbitAi: true, reply: null });
    const { answer, log } = await ask(actor, { question: "Plan my day" }, deps, NOW);
    expect(converse).toHaveBeenCalledTimes(1);
    expect(answer.intent).toBe("plan_day");
    expect(answer.note).toBe(FALLBACK);
    expect(answer.asks).toBe(false);
    expect(logged.map((r) => r.outcome)).toEqual(["ai"]);
    expect(log.outcome).toBe("ai_failed");
    expect(log.proposals).toEqual({ sent: 0, valid: 0, dropped: 0 });
    // A question the rules can't read: the unknown answer, under the same note.
    const unknown = await ask(actor, { question: "Am I overdoing it?" }, deps, NOW);
    expect(unknown.answer).toMatchObject({ intent: null, lines: UNKNOWN, note: FALLBACK });
  });

  it("a thrown call is a failed call", async () => {
    const { deps, converse } = setup({ askOrbitAi: true });
    converse.mockRejectedValueOnce(new Error("boom"));
    const { answer, log } = await ask(actor, { question: "Plan my day" }, deps, NOW);
    expect(answer.note).toBe(FALLBACK);
    expect(log.outcome).toBe("ai_failed");
  });

  it("an invalid reply is a failed call", async () => {
    for (const bad of [
      "just text",
      { asks: false, proposals: [] },
      reply({ message: "" }),
      reply({ message: " \n\t " }),
      reply({ asks: "no" }),
    ]) {
      const { deps, logged } = setup({ askOrbitAi: true, reply: bad });
      const { answer, log } = await ask(actor, { question: "Plan my day" }, deps, NOW);
      expect(answer.intent).toBe("plan_day");
      expect(answer.note).toBe(FALLBACK);
      expect(log.outcome).toBe("ai_failed");
      expect(logged.map((r) => r.outcome)).toEqual(["ai"]);
    }
  });

  it(`capped: rules with the cap note after ${AI_DAILY_CAP} calls today; yesterday's don't count`, async () => {
    const { deps, logged, converse } = setup({ askOrbitAi: true, reply: reply() });
    logged.push(...Array.from({ length: 10 }, () => aiRow(d("2026-12-08"))));
    logged.push(...Array.from({ length: AI_DAILY_CAP - 1 }, () => aiRow()));
    logged.push({ ...aiRow(), outcome: "rules" });
    await ask(actor, { question: "hmm?" }, deps, NOW); // the 50th today
    expect(converse).toHaveBeenCalledTimes(1);
    const { answer, log } = await ask(actor, { question: "Plan my day" }, deps, NOW); // the 51st
    expect(converse).toHaveBeenCalledTimes(1);
    expect(answer.intent).toBe("plan_day");
    expect(answer.note).toBe(CAPPED);
    expect(log.outcome).toBe("capped");
    expect(logged.at(-1)?.outcome).toBe("rules");
  });

  it("switch off: rules, no note, the model is never called", async () => {
    const { deps, logged, converse } = setup({ askOrbitAi: false, reply: reply() });
    const { answer, log } = await ask(actor, { question: "Am I overdoing it?" }, deps, NOW);
    expect(converse).not.toHaveBeenCalled();
    expect(answer).toEqual({
      intent: null,
      lines: UNKNOWN,
      actions: [],
      misfits: [],
      plans: [],
      picker: null,
      note: null,
      asks: false,
    });
    expect(log).toEqual({
      outcome: "rules",
      plans: 1,
      proposals: { sent: 0, valid: 0, dropped: 0 },
      snapshot: { events: 0, tasks: 0 },
    });
    expect(logged.map((r) => r.outcome)).toEqual(["rules"]);
  });

  it("without AI on the server, the same", async () => {
    const { deps } = setup({ askOrbitAi: true });
    const { answer, log } = await ask(
      actor,
      { question: "Plan my day" },
      { ...deps, model: null },
      NOW,
    );
    expect(answer.intent).toBe("plan_day");
    expect(answer.note).toBeNull();
    expect(log.outcome).toBe("rules");
  });

  it("a picker ask never goes to the AI", async () => {
    const { deps, logged, converse } = setup({ askOrbitAi: true, reply: reply() });
    const { answer, log } = await ask(
      actor,
      { question: FREE_TIME_CHIP, picker: { slotStart: null, mood: "any" } },
      deps,
      NOW,
    );
    expect(converse).not.toHaveBeenCalled();
    expect(answer.intent).toBe("free_time");
    expect(answer.note).toBeNull();
    expect(log.outcome).toBe("rules");
    expect(logged.map((r) => r.outcome)).toEqual(["rules"]);
  });

  it("a question back has asks true and no actions", async () => {
    const question = reply({ message: "Which day do you mean?", asks: true });
    const { deps } = setup({ askOrbitAi: true, reply: question });
    const { answer } = await ask(actor, { question: "Plan it" }, deps, NOW);
    expect(answer).toMatchObject({ lines: ["Which day do you mean?"], asks: true, actions: [] });
    // A reply that both asks and proposes a change that fits isn't a question back.
    const both = setup({ askOrbitAi: true, reply: { ...question, proposals: [addStudy] } });
    expect((await ask(actor, { question: "Plan it" }, both.deps, NOW)).answer.asks).toBe(false);
  });

  it("proposals become checked actions", async () => {
    const proposals = [
      addStudy,
      { kind: "move_event", event: "e99", start: "2026-12-10 15:00", end: "2026-12-10 16:00" },
    ];
    const { deps } = setup({ askOrbitAi: true, reply: reply({ proposals }) });
    const { answer, log } = await ask(actor, { question: "Find me study time" }, deps, NOW);
    expect(answer.actions).toHaveLength(1);
    expect(answer.actions[0]).toMatchObject({ kind: "add_event" });
    expect(answer.misfits).toEqual([]);
    expect(log.proposals).toEqual({ sent: 2, valid: 1, dropped: 1 });
  });

  it("two plans are checked one by one, each with its own actions and misfits", async () => {
    const bad = {
      kind: "move_event",
      event: "e99",
      start: "2026-12-10 15:00",
      end: "2026-12-10 16:00",
    };
    const plans = [
      { name: "Go to the party", proposals: [addStudy, bad] },
      { name: "Stay in and rehearse", proposals: [addStudy, bad] },
    ];
    const { deps } = setup({ askOrbitAi: true, reply: reply({ plans }) });
    const { answer, log } = await ask(actor, { question: "Party or rehearse?" }, deps, NOW);
    expect(answer.actions).toEqual([]);
    expect(answer.misfits).toEqual([]);
    expect(answer.plans.map((p) => [p.name, p.actions.length])).toEqual([
      ["Go to the party", 1],
      ["Stay in and rehearse", 1],
    ]);
    expect(log.plans).toBe(2);
    expect(log.proposals.sent).toBe(4);
    expect(log.proposals.valid).toBe(2);
  });

  it("the 20-write cap is per plan", async () => {
    const day = (i: number) => ({
      kind: "add_task",
      title: `Task ${i}`,
      area: null,
    });
    const many = Array.from({ length: 21 }, (_, i) => day(i));
    const plans = [
      { name: "Big", proposals: many },
      { name: "Small", proposals: [day(0)] },
    ];
    const { deps } = setup({ askOrbitAi: true, reply: reply({ plans }) });
    const { answer } = await ask(actor, { question: "Which?" }, deps, NOW);
    expect(answer.plans[0]!.actions).toHaveLength(20);
    expect(answer.plans[0]!.misfits).toHaveLength(1);
    expect(answer.plans[1]!.actions).toHaveLength(1);
    expect(answer.plans[1]!.misfits).toEqual([]);
  });

  it("one valid plan stays at the top level; asks is false when a plan has an action", async () => {
    const one = reply({ asks: true, plans: [{ name: "Only", proposals: [addStudy] }] });
    const { deps } = setup({ askOrbitAi: true, reply: one });
    const { answer, log } = await ask(actor, { question: "Plan it" }, deps, NOW);
    expect(answer.plans).toEqual([]);
    expect(answer.actions).toHaveLength(1);
    expect(answer.asks).toBe(false);
    expect(log.plans).toBe(1);
  });

  it("a failed log write still answers, and warns with the code only", async () => {
    const { deps } = setup();
    deps.basics.log.add = async () => {
      throw new DomainError("storage_failed", "suggestion_log write failed: 08006");
    };
    const { answer } = await ask(actor, { question: "Plan my day" }, deps, NOW);
    expect(answer.intent).toBe("plan_day");
    expect(deps.warn).toHaveBeenCalledWith("assistant.log_failed", { code: "storage_failed" });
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
    const { answer } = await ask(actor, { question: "What should I do? I'm tired" }, deps, NOW);
    expect(answer.intent).toBe("free_time");
    expect(answer.picker?.mood).toBe("low");
  });

  it('"What should I do … I want to go out" asks for social ideas, not about an event', async () => {
    const { deps } = setup();
    const { answer } = await ask(
      actor,
      { question: "What should I do tonight? I want to go out" },
      deps,
      NOW,
    );
    expect(answer.intent).toBe("free_time");
    expect(answer.picker?.mood).toBe("social");
  });

  it("the picker's slot and mood re-ask free time without reading the question again", async () => {
    const { deps, converse } = setup({ askOrbitAi: true, reply: reply() });
    const slotStart = at("2026-12-10", "18:00");
    const { answer } = await ask(
      actor,
      { question: "anything?", picker: { slotStart, mood: "focus" } },
      deps,
      NOW,
    );
    expect(converse).not.toHaveBeenCalled();
    expect(answer.intent).toBe("free_time");
    expect(answer.picker?.mood).toBe("focus");
    expect(answer.picker?.slot?.start).toBe(slotStart);
  });

  it("should I: matches the event by its words, on the day asked about", async () => {
    const { deps } = setup();
    const { answer } = await ask(actor, { question: "Can I go to Jordan's party?" }, deps, NOW);
    expect(answer.intent).toBe("should_i");
    expect(answer.lines[0]).toBe("You can.");
  });

  it("should I: with no shared word, the local embedder picks the event", async () => {
    const { deps, base } = setup();
    base.embedder.vectors.set("the gathering", [1, 0, 0]);
    base.embedder.vectors.set("Jordan's party", [0.9, 0.1, 0]);
    base.embedder.vectors.set("Dentist with Priya", [0, 1, 0]);
    const { answer } = await ask(actor, { question: "Should I skip the gathering?" }, deps, NOW);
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
    const { answer } = await ask(actor, { question: "Should I skip the gathering?" }, deps, NOW);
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
    const { answer } = await ask(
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
    expect((await ask(actor, { question: "Plan tomorrow" }, deps, NOW)).answer.intent).toBe(
      "plan_day",
    );
    const { answer: recap } = await ask(actor, { question: "How is my week going?" }, deps, NOW);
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
    const also = { ...PARTY, alsoLifeAreaIds: [FRIENDS] };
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
    expect(ctx.pastBusy.every((r) => Date.parse(r.start) < Date.parse(at(TODAY, "00:00")))).toBe(
      true,
    );
  });
});

beforeEach(() => {
  n = 100;
});
