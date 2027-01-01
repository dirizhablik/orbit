import { basicsOfDay } from "@/modules/basics/domain";
import { addDays, wallTimeToInstant, type CalendarItem } from "@/modules/events/domain";
import {
  canonicalInstant,
  dayLabel,
  formatClock,
  localMidnightInstant,
  whenText,
  type Instant,
  type LocalDate,
} from "@/modules/shared/domain";
import { taskAreaId, taskLength } from "@/modules/tasks/domain";
import { AiProposalSchema, type AiProposal } from "./ai-reply";
import { MAX_TAP_WRITES, writesOf, type AssistantAction, type AssistantContext } from "./answer";
import type { SnapshotRefs } from "./ask-snapshot";
import { freeStretches } from "./free-time";

const MINUTE_MS = 60_000;
const TOO_MANY = "Too many changes for one tap; ask again for the rest";

/** Epoch ms, half-open `[start, end)`. */
type Range = { start: number; end: number };
type Misfit = { title: string; why: string };
/** A proposal that passed its own checks, as the action it becomes. */
type Candidate = {
  action: AssistantAction;
  /** The new or moved block, which must sit in free time. */
  block: Range | null;
  /** What overlaps with the block are called ("overlaps Study"). */
  name: string;
  /** The changed event's busy time, which this change frees (a move or skip). */
  frees: (Range & { key: string }) | null;
};

const overlaps = (a: Range, b: Range) => a.start < b.end && b.start < a.end;
const sameRange = (a: Range, b: Range) => a.start === b.start && a.end === b.end;

/** The most proposals one reply has checked; the rest are dropped. */
const MAX_PROPOSALS = 50;

/**
 * Checks the AI's proposals (spec "How Orbit checks proposals") and turns the ones that fit into
 * actions for the existing tap, batch and Undo paths. A proposal that fails its schema, names an
 * unknown id, or the wrong kind of item is dropped (counted, never shown); one that doesn't fit is a
 * misfit with Orbit's reason. A new or moved block must sit in one free stretch around the calendar
 * as this answer leaves it: events it moves or skips stop counting at their old time, and its earlier
 * blocks count. One that fits only because another change frees its time `needs` that change. At
 * most `MAX_TAP_WRITES` writes are kept, in order; the rest, and what needs them, are misfits.
 */
export function checkProposals(
  proposals: readonly unknown[],
  refs: SnapshotRefs,
  ctx: AssistantContext,
  window: { from: LocalDate; to: LocalDate },
): { actions: AssistantAction[]; misfits: Misfit[]; dropped: number } {
  const { zone, now } = ctx;
  const nowMs = Date.parse(now);
  const windowEnd = Date.parse(localMidnightInstant(addDays(window.to, 1), zone));
  const clock = (ms: number) => formatClock(canonicalInstant(ms), zone, ctx.timeFormat);
  const span = (r: Range) =>
    `${dayLabel(canonicalInstant(r.start), now, zone)} ${clock(r.start)}–${clock(r.end)}`;
  const wall = (s: string): Instant =>
    wallTimeToInstant(
      s.slice(0, 10) as LocalDate,
      Number(s.slice(11, 13)) * 60 + Number(s.slice(14, 16)),
      zone,
    );
  const rangeOf = (start: Instant, end: Instant) => ({
    start: Date.parse(start),
    end: Date.parse(end),
  });
  const activeAreas = ctx.areas.filter((a) => a.archivedAt === null);
  const areaOf = (name: string | null) =>
    name === null
      ? undefined
      : activeAreas.find((a) => a.name.trim().toLowerCase() === name.trim().toLowerCase());
  const timeProblem = (r: Range) =>
    r.end <= r.start
      ? "It ends before it starts"
      : r.start < nowMs
        ? "That's in the past"
        : r.end > windowEnd
          ? "That's past the two weeks I can see"
          : null;
  const busyOf = (item: CalendarItem) =>
    item.busy && item.timing.kind === "timed"
      ? { ...rangeOf(item.timing.start, item.timing.end), key: item.key }
      : null;

  // Each event or task is changed once per answer; a second change of it is dropped.
  const touched = new Set<string>();
  const once = (key: string) => {
    if (touched.has(key)) return false;
    touched.add(key);
    return true;
  };
  const eventOf = (id: string) => {
    const ref = refs.get(id);
    return ref?.kind === "event" && ref.item.ref !== null && once(ref.item.key) ? ref.item : null;
  };

  /** The proposal's action, a misfit, or null to drop it. */
  function resolve(p: AiProposal): Candidate | Misfit | null {
    switch (p.kind) {
      case "add_event": {
        const [start, end] = [wall(p.start), wall(p.end)];
        const block = rangeOf(start, end);
        const label = `Add ${p.title}, ${span(block)}`;
        const why = timeProblem(block);
        if (why) return { title: label, why };
        const event = { title: p.title, start, end, lifeAreaId: areaOf(p.area)?.id ?? null };
        return { action: { label, kind: "add_event", event }, block, name: p.title, frees: null };
      }
      case "move_event": {
        const item = eventOf(p.event);
        if (!item?.ref) return null;
        const [start, end] = [wall(p.start), wall(p.end)];
        const block = rangeOf(start, end);
        const label = `Move ${item.title} to ${span(block)}`;
        if (item.timing.kind !== "timed") {
          return { title: label, why: "Orbit can only move timed events" };
        }
        const why = timeProblem(block);
        if (why) return { title: label, why };
        return {
          action: {
            label,
            kind: "edit_event",
            target: item.ref,
            itemKey: item.key,
            start,
            end,
            title: item.title,
            lifeAreaId: item.lifeAreaId,
            was: { start: item.timing.start, end: item.timing.end },
          },
          block,
          name: item.title,
          frees: busyOf(item),
        };
      }
      case "skip_event": {
        const item = eventOf(p.event);
        if (!item?.ref) return null;
        const label = `Skip ${item.title}`;
        const t = item.timing;
        const ends =
          t.kind === "timed"
            ? Date.parse(t.end)
            : t.kind === "all_day"
              ? Date.parse(localMidnightInstant(t.endDate, zone))
              : Infinity;
        if (ends <= nowMs) return { title: label, why: "That's in the past" };
        const followUp =
          p.followUp === null ? null : { title: p.followUp, lifeAreaId: item.lifeAreaId };
        return {
          action: {
            label,
            kind: "cancel_event",
            target: item.ref,
            itemKey: item.key,
            was: t.kind === "timed" ? { start: t.start, end: t.end } : null,
            followUp,
          },
          block: null,
          name: item.title,
          frees: busyOf(item),
        };
      }
      case "schedule_task": {
        const ref = refs.get(p.task);
        if (ref?.kind !== "task" || !once(ref.task.id)) return null;
        const { task } = ref;
        const start = wall(p.start);
        // The block is as long as scheduleTaskAction makes it: the estimate, else the default.
        const end = canonicalInstant(Date.parse(start) + taskLength(task) * MINUTE_MS);
        const block = rangeOf(start, end);
        const label = `Schedule ${task.title}, ${whenText(start, now, zone, ctx.timeFormat)}`;
        const why = timeProblem(block);
        if (why) return { title: label, why };
        const lifeAreaId = taskAreaId(task, null, ctx.areas);
        return {
          action: {
            label,
            kind: "schedule_task",
            taskId: task.id,
            title: task.title,
            start,
            end,
            lifeAreaId,
          },
          block,
          name: task.title,
          frees: null,
        };
      }
      case "add_task": {
        const lifeAreaId = areaOf(p.area)?.id ?? null;
        const label = `Add to Inbox: ${p.title}`;
        return {
          action: { label, kind: "add_task", title: p.title, lifeAreaId },
          block: null,
          name: p.title,
          frees: null,
        };
      }
      case "start_habit": {
        const label = `Start a habit: ${p.title}, ${p.timesPerWeek}× a week`;
        const area = areaOf(p.area);
        if (!area) return { title: label, why: `No area called ${p.area}` };
        const { title, timesPerWeek } = p;
        return {
          action: { label, kind: "create_habit", title, lifeAreaId: area.id, timesPerWeek },
          block: null,
          name: title,
          frees: null,
        };
      }
    }
  }

  let dropped = Math.max(0, proposals.length - MAX_PROPOSALS);
  const misfits: Array<Misfit & { at: number }> = [];
  const candidates: Array<Candidate & { at: number }> = [];
  proposals.slice(0, MAX_PROPOSALS).forEach((raw, at) => {
    const parsed = AiProposalSchema.safeParse(raw);
    const result = parsed.success ? resolve(parsed.data) : null;
    if (result === null) dropped += 1;
    else if ("why" in result) misfits.push({ ...result, at });
    else candidates.push({ ...result, at });
  });

  // Named busy time, for a misfit's reason: the window's events, then its meals, walks and nights.
  const events = ctx.windowDays
    .flatMap((day) => day.timed)
    .flatMap((item) => {
      const r = busyOf(item);
      return r ? [{ ...r, name: item.title }] : [];
    });
  const basics = ctx.windowDays.flatMap((day, i) =>
    basicsOfDay(day, ctx.basics, zone, now, {
      prev: ctx.windowDays[i - 1],
      next: ctx.windowDays[i + 1],
    }).flatMap((b) => {
      if (!("start" in b) || (b.kind === "meal" && b.skipped)) return [];
      const name =
        b.kind === "meal"
          ? b.name
          : b.kind === "sleep"
            ? "your sleep"
            : b.kind === "wind"
              ? "your wind-down"
              : "your walk";
      return [{ ...rangeOf(b.start, b.end), name }];
    }),
  );

  // Fit every block around the answer's changes. A move that doesn't fit frees nothing, which can
  // change what fits after it, so repeat until the moves that free time all fit.
  let freeing = candidates.filter((c) => c.frees !== null);
  let placed: typeof candidates = [];
  let unfit = new Map<Candidate, string>();
  for (;;) {
    placed = [];
    unfit = new Map();
    const base = without(
      ctx.busy,
      freeing.map((c) => c.frees!),
    );
    const freedKeys = new Set(freeing.map((c) => c.frees!.key));
    for (const c of candidates) {
      if (c.block === null) continue;
      // A move never collides with its own old time.
      const own = c.frees && !freedKeys.has(c.frees.key) ? [c.frees] : [];
      const busy = without([...base, ...placed.map((p) => instants(p.block!))], own);
      const block = c.block;
      const fits = freeStretches(ctx, { days: 15, minMinutes: 0, busy }).some(
        (s) => Date.parse(s.start) <= block.start && block.end <= Date.parse(s.end),
      );
      if (fits) {
        placed.push(c);
        continue;
      }
      const hit = [
        ...placed.map((p) => ({ ...p.block!, name: p.name })),
        ...events.filter((e) => !freedKeys.has(e.key) && e.key !== c.frees?.key),
        ...basics,
      ].find((r) => overlaps(r, block));
      unfit.set(c, hit ? `overlaps ${hit.name}` : "That time isn't free");
    }
    const still = freeing.filter((c) => !unfit.has(c));
    if (still.length === freeing.length) break;
    freeing = still;
  }

  const accepted = candidates.filter((c) => c.block === null || placed.includes(c));
  // What it needs: the other changes whose freed time it sits on (it wouldn't fit alone).
  const needs = new Map(
    accepted.map((c) => [
      c,
      c.block === null ? [] : freeing.filter((o) => o !== c && overlaps(o.frees!, c.block!)),
    ]),
  );

  // The write cap: keep changes in order while they fit, then the rest, and what needs them, go.
  const capped = new Set<Candidate>();
  let writes = 0;
  for (const c of accepted) {
    const w = writesOf(c.action);
    if (capped.size === 0 && writes + w <= MAX_TAP_WRITES) writes += w;
    else capped.add(c);
  }
  for (let grew = true; grew;) {
    grew = false;
    for (const c of accepted) {
      if (!capped.has(c) && needs.get(c)!.some((o) => capped.has(o))) {
        capped.add(c);
        grew = true;
      }
    }
  }

  const kept = accepted.filter((c) => !capped.has(c));
  const index = new Map<Candidate, number>(kept.map((c, i) => [c, i]));
  /** Everything `c` needs, directly or through what it needs, dependencies first. */
  const allNeeds = (c: (typeof kept)[number]) => {
    const order: typeof kept = [];
    const seen = new Set([c]); // a swap needs each other: stop at what's seen
    const visit = (x: (typeof kept)[number]) => {
      for (const o of needs.get(x)!) {
        if (seen.has(o)) continue;
        seen.add(o);
        visit(o);
        order.push(o);
      }
    };
    visit(c);
    return order;
  };
  const actions = kept.map((c): AssistantAction => {
    const n = allNeeds(c).map((o) => index.get(o)!);
    return n.length > 0 ? { ...c.action, needs: n } : c.action;
  });
  const all = [
    ...misfits,
    ...candidates.flatMap((c) => {
      const why = unfit.get(c) ?? (capped.has(c) ? TOO_MANY : null);
      return why ? [{ title: c.action.label, why, at: c.at }] : [];
    }),
  ].sort((a, b) => a.at - b.at);
  return { actions, misfits: all.map(({ title, why }) => ({ title, why })), dropped };
}

const instants = (r: Range) => ({ start: canonicalInstant(r.start), end: canonicalInstant(r.end) });

/** `ranges` less one equal range for each of `remove` (two events at the same time stay one). */
function without<T extends { start: string; end: string }>(
  ranges: readonly T[],
  remove: readonly Range[],
): T[] {
  const out = [...ranges];
  for (const r of remove) {
    const i = out.findIndex((x) =>
      sameRange({ start: Date.parse(x.start), end: Date.parse(x.end) }, r),
    );
    if (i >= 0) out.splice(i, 1);
  }
  return out;
}
