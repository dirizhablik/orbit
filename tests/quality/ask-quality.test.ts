// A manual quality check, not in CI: about ten questions against the real configured model (AI_*
// from .env.local), on a made-up calendar built here, never real data. Run `pnpm test:quality` and
// read the printed answers; it asserts only that each reply parses and its proposals can be checked.
import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createOpenAICompatibleModel } from "@/infrastructure/ai/openai-compatible";
import { aiConfig, parseServerEnv } from "@/infrastructure/config/env-schema";
import type { Turn } from "@/modules/assistant/application/ports";
import {
  AiReplySchema,
  buildSnapshot,
  checkProposals,
  plansOf,
  type AssistantContext,
} from "@/modules/assistant/domain";
import { basicsBusy, DEFAULT_ROUTINE, type BasicsContext } from "@/modules/basics/domain";
import {
  addDays,
  wallTimeToInstant,
  type CalendarDay,
  type CalendarItem,
  type EventRef,
} from "@/modules/events/domain";
import {
  LifeAreaIdSchema,
  TaskIdSchema,
  type LocalDate,
  type TimeZoneId,
} from "@/modules/shared/domain";
import { busyRanges } from "@/modules/tasks/application/schedule";
import { makeArea, makeTask } from "../unit/fixtures";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const config = aiConfig(parseServerEnv(process.env));

const NY = "America/New_York" as TimeZoneId;
const at = (date: string, time: string) =>
  wallTimeToInstant(date as LocalDate, Number(time.slice(0, 2)) * 60 + Number(time.slice(3)), NY);
const id = () => crypto.randomUUID();
/** The answers are this check's output, for the developer to read. */
const print = (text: string) => process.stdout.write(`${text}\n`);

// Wednesday 2027-01-13, 10:00 in New York; the window runs Mon Jan 11 to Wed Jan 27.
const NOW = at("2027-01-13", "10:00");
const area = (name: string, sortOrder: number) =>
  makeArea({ id: LifeAreaIdSchema.parse(id()), name, sortOrder });
const [school, gym, friends, work] = [
  area("School", 0),
  area("Gym", 1),
  area("Friends", 2),
  area("Work", 3),
];

let n = 0;
function event(
  title: string,
  date: string,
  from: string,
  to: string,
  areaId: string,
  endDate = date,
): [string, CalendarItem] {
  n += 1;
  return [
    date,
    {
      key: `k${n}`,
      kind: "event",
      title,
      timing: { kind: "timed", start: at(date, from), end: at(endDate, to) },
      lifeAreaId: LifeAreaIdSchema.parse(areaId),
      alsoLifeAreaIds: [],
      areaGuess: null,
      origin: null,
      sourceColor: null,
      location: null,
      notes: null,
      meetingLink: null,
      busy: true,
      ref: { id: `ev-${n}` } as unknown as EventRef,
      repeat: null,
      rule: null,
      firstOfSeries: false,
      overdue: false,
      task: null,
    },
  ];
}

const items = [
  ...["2027-01-11", "2027-01-13", "2027-01-15", "2027-01-18", "2027-01-20", "2027-01-22"].map((d) =>
    event("Statistics lecture", d, "10:00", "11:15", school.id),
  ),
  ...["2027-01-12", "2027-01-14", "2027-01-19", "2027-01-21"].map((d) =>
    event("Gym", d, "17:00", "18:00", gym.id),
  ),
  event("Gym", "2027-01-16", "11:00", "12:00", gym.id),
  event("Work shift", "2027-01-15", "13:00", "18:00", work.id),
  event("Yoga", "2027-01-17", "09:00", "10:00", gym.id),
  event("Party at Sam's", "2027-01-17", "21:00", "01:00", friends.id, "2027-01-18"),
  event("Final presentation", "2027-01-18", "13:00", "14:00", school.id),
  event("Dinner with Alex", "2027-01-23", "19:00", "21:00", friends.id),
];
const days: CalendarDay[] = [];
for (let d = "2027-01-11" as LocalDate; d <= "2027-01-27"; d = addDays(d, 1)) {
  const timed = items.filter(([date]) => date === d).map(([, item]) => item);
  days.push({ date: d, allDay: [], timed, due: [] });
}
const basics: BasicsContext = {
  routine: DEFAULT_ROUTINE,
  places: [],
  walks: [],
  overrides: [],
  sleepOverrides: [],
};
const ahead = days.filter((d) => d.date >= "2027-01-13");
const ctx: AssistantContext = {
  now: NOW,
  zone: NY,
  timeFormat: "12h",
  weekStartsOn: "monday",
  days: ahead.filter((d) => d.date < "2027-01-21"),
  busy: [...busyRanges(ahead), ...basicsBusy(ahead, basics, NY, NOW)],
  pastBusy: [],
  basics,
  tasks: [
    makeTask({
      id: TaskIdSchema.parse(id()),
      title: "Rehearse presentation",
      lifeAreaId: school.id,
      estimateMinutes: 90,
      due: { kind: "date", date: "2027-01-17" as LocalDate, timeZone: NY },
    }),
    makeTask({ id: TaskIdSchema.parse(id()), title: "Laundry", estimateMinutes: 45 }),
  ],
  slipping: [],
  people: [],
  habits: [],
  areas: [school, gym, friends, work],
  me: { lead: "", bars: [], goals: [] },
  windowDays: days,
  habitDoneThisWeek: {},
  activityAreaId: null,
};

/**
 * Each question, with the one before it as history when it's a follow-up; `adds` must name one of
 * its valid add_task or add_event proposals.
 */
const QUESTIONS: { question: string; followUp?: true; adds?: RegExp }[] = [
  {
    question:
      "I want to go to the party Sunday 9pm but I also have a final presentation Monday and don't want to skip gym. Should I go, what's the best plan?",
  },
  { question: "what should I do this week since im pretty free" },
  { question: "plan my week" },
  { question: "should I start a new job?" },
  { question: "skip yoga or the party?" },
  { question: "Can I fit a long run on Saturday?" },
  { question: "what about Sunday instead?", followUp: true },
  { question: "when should I rehearse my presentation?" },
  { question: "how is my week going?" },
  { question: "move tomorrow's gym to the morning" },
  { question: "Plan my afternoon. Also I need to call mom.", adds: /mom/i },
];

describe.skipIf(!config)("Ask Orbit with the real model (made-up calendar)", () => {
  const model = createOpenAICompatibleModel({
    baseUrl: config?.baseUrl ?? "",
    apiKey: config?.apiKey ?? "",
    model: config?.model ?? "",
    timeoutMs: 60_000,
    onError: (code) => print(`  (model error: ${code})`),
  });
  const { snapshot, refs } = buildSnapshot(ctx);
  let last: Turn[] = [];

  for (const { question, followUp, adds } of QUESTIONS) {
    it(question, { timeout: 90_000 }, async () => {
      const history = followUp ? last : [];
      const raw = await model.converse({ question, history, snapshot });
      const reply = AiReplySchema.safeParse(raw);
      const added: string[] = [];
      const out = [`\nQ: ${question}${followUp ? " (follow-up)" : ""}`];
      if (reply.success) {
        out.push(`A${reply.data.asks ? " (asks back)" : ""}: ${reply.data.message}`);
        // Each plan is checked on its own, as the app does.
        for (const plan of plansOf(reply.data)) {
          const { actions, misfits, dropped } = checkProposals(
            plan.proposals,
            refs,
            ctx,
            snapshot.window,
          );
          if (plan.name !== null) out.push(` Plan: ${plan.name}`);
          for (const a of actions) {
            const needs = (a.needs ?? []).map((j) => actions[j]!.label);
            out.push(`  + ${a.label}${needs.length ? ` (also: ${needs.join(", ")})` : ""}`);
            if (a.kind === "add_task") added.push(a.title);
            if (a.kind === "add_event") added.push(a.event.title);
          }
          for (const m of misfits) out.push(`  x ${m.title}: ${m.why}`);
          if (dropped > 0) out.push(`  (${dropped} dropped)`);
        }
        last = [
          { who: "you", text: question },
          { who: "orbit", text: reply.data.message },
        ];
      } else out.push("A: (no valid reply)");
      print(out.join("\n"));
      expect(reply.success).toBe(true);
      // The ids are for proposals; the person reads titles, never "e9" or "t1".
      if (reply.success) expect(reply.data.message).not.toMatch(/\b[et]\d+\b/);
      if (adds) expect(added.some((title) => adds.test(title))).toBe(true);
    });
  }
});
