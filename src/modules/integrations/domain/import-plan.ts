import type { EventTiming } from "@/modules/events/domain/event";
import {
  occurrences,
  parseDateList,
  type Occurrence,
  parseRule,
  type RepeatRule,
} from "@/modules/events/domain/recurrence";
import type { NewEvent } from "@/modules/events/domain/stored-event";
import type { LifeArea } from "@/modules/life-areas/domain";
import {
  canonicalInstant,
  localMidnightInstant,
  LocalDateSchema,
  type EventId,
  type Instant,
  type InstantRange,
  type LifeAreaId,
  type LocalDate,
  type TimeZoneId,
} from "@/modules/shared/domain";
import { resolveAreaId } from "./areas";
import type { GoogleItem } from "./google-mapping";
import type { ImportRecord } from "./imports";
import type { ImportedEventDraft } from "./synced-items";

export type ImportStep =
  | { kind: "create"; key: string; event: Omit<NewEvent, "id">; seriesKey?: string } // exception → its series' key
  | { kind: "record"; key: string } // seen, no event
  | { kind: "instances"; seriesExternalId: string } // unsupported rule: fetch and import as one-offs
  | { kind: "replace"; eventId: EventId } // unedited Canvas duplicate
  | { kind: "wait"; key: string }; // occurrence whose series isn't imported yet: not recorded

interface CalendarInfo {
  name: string;
  defaultLifeAreaId: LifeAreaId | null;
  zone: TimeZoneId;
}

const DAY_MS = 86_400_000;
const ms = Date.parse;

/** A shared word of 4+ letters, case-insensitive, outside `[brackets]`, at exactly the same range. */
export function isDuplicateClass(
  a: { title: string; range: InstantRange },
  b: { title: string; range: InstantRange },
): boolean {
  if (ms(a.range.start) !== ms(b.range.start) || ms(a.range.end) !== ms(b.range.end)) return false;
  const words = (title: string) =>
    new Set(
      title
        .replace(/\[[^\]]*\]/g, " ")
        .toLowerCase()
        .match(/\p{L}{4,}/gu) ?? [],
    );
  const theirs = words(b.title);
  return [...words(a.title)].some((word) => theirs.has(word));
}

type SeriesTemplate = {
  eventId: EventId | null;
  importedAt: Instant;
  draft: ImportedEventDraft | null;
};

export function planGoogleImport(input: {
  items: GoogleItem[];
  seen: Map<string, ImportRecord>;
  seenIcalUids: Set<string>;
  /** By series external id. `draft` is the series as imported (null when its event is gone). */
  seriesImportedAt: Map<string, SeriesTemplate>;
  canvasCandidates: {
    id: EventId;
    title: string;
    range: InstantRange;
    edited: boolean;
    /** The user's areas on it; null unless they set them. */
    areas: { lifeAreaId: LifeAreaId | null; alsoLifeAreaIds: LifeAreaId[] } | null;
  }[];
  calendar: CalendarInfo;
  areas: LifeArea[];
  viewerZone: TimeZoneId;
  now: Instant;
}): ImportStep[] {
  const { calendar, areas } = input;
  const steps: ImportStep[] = [];
  const taken = new Set<string>(); // keys with a step
  const instanceTaken = new Set<string>(); // series|originalStart with an exception
  const replaced = new Set<EventId>();
  // Series created in this batch, as `seriesImportedAt` entries keyed by external id.
  const inBatch = new Map<string, SeriesTemplate>();
  const unsupported = new Set<string>(); // series asking for instances
  const synthesized: { master: string; steps: ImportStep[] }[] = [];
  type UserAreas = NonNullable<(typeof input.canvasCandidates)[number]["areas"]>;
  // Explicit occurrence id → the areas the user gave the Canvas copy it replaces.
  const sortedOccurrences = new Map<string, UserAreas>();
  const asUsers = (areas: UserAreas | null | undefined) =>
    areas ? { ...areas, areaSetByUser: true } : {};

  const area = (title: string) => resolveAreaId(title, calendar, areas);
  const fresh = (d: ImportedEventDraft, over: Partial<Omit<NewEvent, "id">> = {}) => ({
    timing: d.timing,
    title: d.title,
    notes: d.notes,
    location: d.location,
    meetingLink: d.meetingLink,
    busy: d.busy,
    cancelled: false,
    lifeAreaId: area(d.title),
    alsoLifeAreaIds: [],
    areaGuess: null,
    areaSetByUser: false,
    taskId: null,
    rule: null,
    recurringEventId: null,
    originalStart: null,
    ...over,
  });
  const claim = (key: string) => (taken.has(key) ? false : (taken.add(key), true));

  const replacements = (d: ImportedEventDraft, ranges: InstantRange[]): ImportStep[] => {
    const out: ImportStep[] = [];
    for (const candidate of input.canvasCandidates) {
      if (candidate.edited || replaced.has(candidate.id)) continue;
      const hit = ranges.some((range) =>
        isDuplicateClass(
          { title: d.title, range },
          { title: candidate.title, range: candidate.range },
        ),
      );
      if (!hit) continue;
      replaced.add(candidate.id);
      out.push({ kind: "replace", eventId: candidate.id });
    }
    return out;
  };

  const explicitIds = new Set<string>();
  const explicitInstances = new Set<string>();
  for (const item of input.items) {
    if (item.kind !== "occurrence") continue;
    explicitIds.add(item.externalId);
    explicitInstances.add(instanceKey(item.seriesExternalId, item.originalStart));
  }

  // Masters first, so occurrences of a series created in this batch can point at it.
  for (const item of input.items) {
    if (item.kind !== "one_off" && item.kind !== "series") continue;
    const key = item.externalId;
    if (taken.has(key) || input.seen.has(key)) continue;
    if (item.icalUid !== null && input.seenIcalUids.has(item.icalUid)) {
      taken.add(key);
      if (item.kind === "series")
        inBatch.set(key, { eventId: null, importedAt: input.now, draft: null });
      steps.push({ kind: "record", key });
      continue;
    }
    if (item.kind === "one_off") {
      taken.add(key);
      const swaps = replacements(item.draft, [timingRange(item.draft.timing, input.viewerZone)]);
      // The Google copy takes the areas the user gave the first Canvas copy it replaces.
      const kept = swaps
        .map((step) =>
          input.canvasCandidates.find((c) => step.kind === "replace" && c.id === step.eventId),
        )
        .find((c) => c?.areas)?.areas;
      steps.push(
        {
          kind: "create",
          key,
          event: fresh(item.draft, asUsers(kept)),
        },
        ...swaps,
      );
      continue;
    }

    const rule = dateListsFit(item.recurrence, item.draft.timing, calendar.zone)
      ? onlyRule(item.recurrence, item.draft.timing)
      : "unsupported";
    if (rule === "unsupported") {
      steps.push({ kind: "instances", seriesExternalId: key });
      unsupported.add(key);
      continue;
    }
    taken.add(key);
    inBatch.set(key, { eventId: null, importedAt: input.now, draft: item.draft });
    steps.push({ kind: "create", key, event: fresh(item.draft, { rule }) });
    steps.push(...seriesReplacements(item, rule));
    synthesized.push({ master: key, steps: dateListSteps(item) });
  }

  function seriesReplacements(item: Extract<GoogleItem, { kind: "series" }>, rule: RepeatRule) {
    const open = input.canvasCandidates.filter((c) => !c.edited && !replaced.has(c.id));
    if (open.length === 0) return [];
    const window = {
      start: canonicalInstant(Math.min(...open.map((c) => ms(c.range.start)))),
      end: canonicalInstant(Math.max(...open.map((c) => ms(c.range.end)))),
    };
    const t = item.draft.timing;
    const zone = t.kind === "timed" ? t.timeZone : calendar.zone;
    const excluded = new Set<string>(
      item.recurrence
        .filter((line) => line.startsWith("EXDATE"))
        .flatMap((line) => parseDateList(line, zone) ?? []) // validated by dateListsFit
        .map((value) => instanceKey("", value)),
    );
    // An instance Google sent explicitly (cancelled or moved) is not covered by the rule.
    const slots: { range: InstantRange; occurrence?: Occurrence; explicitId?: string }[] =
      occurrences({ timing: t, rule }, window, input.viewerZone)
        .filter(
          (o) =>
            !excluded.has(instanceKey("", o.originalStart)) &&
            !explicitInstances.has(instanceKey(item.externalId, o.originalStart)),
        )
        .map((o) => ({ range: timingRange(o.timing, input.viewerZone), occurrence: o }));
    // A moved occurrence is a real Google event at its new time and may duplicate a Canvas one.
    for (const other of input.items) {
      if (other.kind !== "occurrence" || other.seriesExternalId !== item.externalId) continue;
      if (other.draft && other.updated !== null && ms(other.updated) <= ms(input.now)) {
        slots.push({
          range: timingRange(other.draft.timing, input.viewerZone),
          explicitId: other.externalId,
        });
      }
    }
    const swaps = replacements(
      item.draft,
      slots.map((slot) => slot.range),
    );
    // A week the user sorted keeps their areas: as Google's own exception if it sent one,
    // else as a one-week exception of the series.
    const kept: ImportStep[] = [];
    for (const swap of swaps) {
      const candidate = input.canvasCandidates.find(
        (c) => swap.kind === "replace" && c.id === swap.eventId,
      );
      if (!candidate?.areas) continue;
      const slot = slots.find(({ range }) =>
        isDuplicateClass({ title: item.draft.title, range }, candidate),
      );
      if (slot?.explicitId !== undefined) {
        sortedOccurrences.set(slot.explicitId, candidate.areas);
        continue;
      }
      const o = slot?.occurrence;
      if (!o) continue;
      const key = `${item.externalId}_${compactForm(o.originalStart)}`;
      if (input.seen.has(key) || !claim(key)) continue;
      instanceTaken.add(instanceKey(item.externalId, o.originalStart));
      kept.push({
        kind: "create",
        key,
        seriesKey: item.externalId,
        event: fresh(item.draft, {
          timing: o.timing,
          originalStart: o.originalStart,
          ...asUsers(candidate.areas),
        }),
      });
    }
    return [...swaps, ...kept];
  }

  function dateListSteps(item: Extract<GoogleItem, { kind: "series" }>): ImportStep[] {
    const t = item.draft.timing;
    const zone = t.kind === "timed" ? t.timeZone : calendar.zone;
    const out: ImportStep[] = [];
    for (const line of item.recurrence) {
      const cancelled = line.startsWith("EXDATE");
      if (!cancelled && !line.startsWith("RDATE")) continue;
      for (const raw of parseDateList(line, zone) ?? []) {
        // validated by dateListsFit
        const value = LocalDateSchema.safeParse(raw).success ? raw : canonicalInstant(raw);
        const timing = timingAt(t, value);
        if (!timing) continue;
        const key = `${item.externalId}_${compactForm(value)}`;
        out.push(
          cancelled
            ? {
                kind: "create",
                key,
                seriesKey: item.externalId,
                event: fresh(item.draft, { timing, cancelled: true, originalStart: value }),
              }
            : { kind: "create", key, event: fresh(item.draft, { timing }) },
        );
      }
    }
    return out;
  }

  for (const item of input.items) {
    switch (item.kind) {
      case "cancelled":
        if (!input.seen.has(item.externalId) && claim(item.externalId)) {
          steps.push({ kind: "record", key: item.externalId });
        }
        break;
      case "occurrence": {
        const key = item.externalId;
        if (input.seen.has(key) || taken.has(key)) break;
        const series =
          inBatch.get(item.seriesExternalId) ?? input.seriesImportedAt.get(item.seriesExternalId);
        if (!series) {
          if (!unsupported.has(item.seriesExternalId)) steps.push({ kind: "wait", key });
          break;
        }
        const ik = instanceKey(item.seriesExternalId, item.originalStart);
        if (instanceTaken.has(ik)) break;
        const template = series.draft;
        const changedAfterImport =
          item.updated === null || ms(item.updated) > ms(series.importedAt);
        const batchSeries = inBatch.has(item.seriesExternalId);
        // The series' event is gone (deleted) or never made: nothing to link an exception to.
        if ((series.eventId === null && !batchSeries) || changedAfterImport || template === null) {
          if (claim(key)) steps.push({ kind: "record", key });
          break;
        }
        // Moved between timed and all-day: an exception keeps its series' kind, so the original
        // slot is cancelled and the moved copy becomes a one-off under a derived key.
        const moved =
          item.draft !== null && item.draft.timing.kind !== template.timing.kind
            ? item.draft
            : null;
        const kept = moved ? null : item.draft;
        const timing = kept?.timing ?? timingAt(template.timing, item.originalStart);
        if (!timing) {
          if (claim(key)) steps.push({ kind: "record", key });
          break;
        }
        claim(key);
        const d = kept ?? template;
        const userAreas = asUsers(sortedOccurrences.get(key));
        const step: ImportStep = {
          kind: "create",
          key,
          ...(batchSeries ? { seriesKey: item.seriesExternalId } : {}),
          event: fresh(d, {
            timing,
            cancelled: kept === null,
            originalStart: item.originalStart,
            recurringEventId: batchSeries ? null : series.eventId,
            ...(moved ? {} : userAreas),
          }),
        };
        // Guard: an exception with no series link would fail the whole import transaction.
        if (step.event.recurringEventId === null && step.seriesKey === undefined) {
          steps.push({ kind: "record", key });
          break;
        }
        instanceTaken.add(ik);
        steps.push(step);
        if (moved && claim(`${key}#moved`)) {
          steps.push({ kind: "create", key: `${key}#moved`, event: fresh(moved, userAreas) });
        }
        break;
      }
      default:
        break;
    }
  }

  for (const { master, steps: extra } of synthesized) {
    for (const step of extra) {
      if (step.kind !== "create") continue;
      const exdate = step.seriesKey !== undefined;
      const ik = instanceKey(
        master,
        step.event.originalStart ??
          (step.event.timing.kind === "timed"
            ? step.event.timing.start
            : step.event.timing.startDate),
      );
      if (input.seen.has(step.key) || explicitIds.has(step.key) || taken.has(step.key)) continue;
      if (exdate && (explicitInstances.has(ik) || instanceTaken.has(ik))) continue;
      taken.add(step.key);
      if (exdate) instanceTaken.add(ik);
      steps.push(step);
    }
  }
  return steps;
}

export function planCanvasImport(input: {
  items: { externalId: string; draft: ImportedEventDraft }[];
  seen: Map<string, ImportRecord>;
  existing: { title: string; range: InstantRange }[];
  calendar: CalendarInfo;
  areas: LifeArea[];
  viewerZone: TimeZoneId;
}): ImportStep[] {
  const done = new Set<string>();
  const steps: ImportStep[] = [];
  for (const { externalId: key, draft: d } of input.items) {
    if (input.seen.has(key) || done.has(key)) continue;
    done.add(key);
    const mine = { title: d.title, range: timingRange(d.timing, input.viewerZone) };
    if (input.existing.some((other) => isDuplicateClass(mine, other))) {
      steps.push({ kind: "record", key });
      continue;
    }
    steps.push({
      kind: "create",
      key,
      event: {
        timing: d.timing,
        title: d.title,
        notes: d.notes,
        location: d.location,
        meetingLink: d.meetingLink,
        busy: d.busy,
        cancelled: false,
        lifeAreaId: resolveAreaId(d.title, input.calendar, input.areas),
        alsoLifeAreaIds: [],
        areaGuess: null,
        areaSetByUser: false,
        taskId: null,
        rule: null,
        recurringEventId: null,
        originalStart: null,
      },
    });
  }
  return steps;
}

const instanceKey = (seriesId: string, originalStart: Instant | LocalDate) =>
  `${seriesId}|${LocalDateSchema.safeParse(originalStart).success ? originalStart : canonicalInstant(originalStart)}`;

/** Every EXDATE/RDATE line parses and has values of the series' kind; else the series is unsupported. */
function dateListsFit(lines: string[], timing: EventTiming, calendarZone: TimeZoneId): boolean {
  const zone = timing.kind === "timed" ? timing.timeZone : calendarZone;
  return lines
    .filter((line) => line.startsWith("EXDATE") || line.startsWith("RDATE"))
    .every((line) => {
      const values = parseDateList(line, zone);
      return values !== null && values.every((value) => timingAt(timing, value) !== null);
    });
}

/** The one RRULE line, parsed; no RRULE or several is unsupported. */
function onlyRule(lines: string[], timing: EventTiming) {
  const rules = lines.filter((line) => line.startsWith("RRULE"));
  return rules.length === 1 ? parseRule(rules[0]!, timing) : "unsupported";
}

/** Google's instance-id suffix: `YYYYMMDDTHHMMSSZ` for an instant, `YYYYMMDD` for a date. */
const compactForm = (value: Instant | LocalDate) => value.replace(/[-:]/g, "");

/** The series' timing for the occurrence starting at `start` (same length); null if the kind differs. */
function timingAt(series: EventTiming, start: Instant | LocalDate): EventTiming | null {
  const isDate = LocalDateSchema.safeParse(start).success;
  if (series.kind === "timed" && !isDate) {
    return {
      kind: "timed",
      start: canonicalInstant(start),
      end: canonicalInstant(ms(start) + ms(series.end) - ms(series.start)),
      timeZone: series.timeZone,
    };
  }
  if (series.kind === "all_day" && isDate) {
    const days = (ms(series.endDate) - ms(series.startDate)) / DAY_MS;
    return {
      kind: "all_day",
      startDate: LocalDateSchema.parse(start),
      endDate: LocalDateSchema.parse(
        new Date(ms(start) + days * DAY_MS).toISOString().slice(0, 10),
      ),
    };
  }
  return null;
}

function timingRange(timing: EventTiming, viewerZone: TimeZoneId): InstantRange {
  return timing.kind === "timed"
    ? { start: timing.start, end: timing.end }
    : {
        start: localMidnightInstant(timing.startDate, viewerZone),
        end: localMidnightInstant(timing.endDate, viewerZone),
      };
}
