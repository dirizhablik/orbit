import { areaIdsOf } from "@/modules/events/domain";
import type { Habit } from "@/modules/habits/domain";
import type { LifeAreaId } from "@/modules/shared/domain";
import { habitMatches } from "./habits";
import type { Span, Week } from "./time";

export function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

export type TrackSuggestion = { key: string; title: string; weeks: number; perWeek: number };

/** An untracked title that keeps recurring in the area over the 6 full weeks before this one. */
export function trackSuggestion(input: {
  areaId: LifeAreaId;
  spans: readonly Span[];
  weeks: readonly Week[]; // historyWeeks: oldest first, last is the current week
  habits: readonly Habit[];
  hidden: ReadonlySet<string>;
}): TrackSuggestion | null {
  const window = input.weeks.slice(-7, -1);
  const active = input.habits.filter((h) => h.active && h.lifeAreaId === input.areaId);
  // Per normalized title: events by key (first day wins), their spellings.
  const byTitle = new Map<string, { events: Map<string, Span>; spellings: Map<string, number> }>();
  for (const s of input.spans) {
    if (!areaIdsOf(s).includes(input.areaId)) continue;
    const norm = normalizeTitle(s.title);
    if (!norm) continue;
    const entry = byTitle.get(norm) ?? { events: new Map(), spellings: new Map() };
    const seen = entry.events.get(s.key);
    if (!seen) entry.spellings.set(s.title, (entry.spellings.get(s.title) ?? 0) + 1);
    if (!seen || s.date < seen.date) entry.events.set(s.key, s);
    byTitle.set(norm, entry);
  }

  let best: (TrackSuggestion & { events: number }) | null = null;
  for (const [norm, { events, spellings }] of byTitle) {
    const key = `track:${input.areaId}:${norm}`;
    if (input.hidden.has(key)) continue;
    const counts = window
      .map((w) => [...events.values()].filter((s) => s.date >= w.start && s.date < w.end).length)
      .filter((n) => n > 0)
      .sort((a, b) => a - b);
    if (counts.length < 4) continue;
    const title = [...spellings].sort((a, b) => b[1] - a[1])[0]![0];
    if (title.length > 200) continue; // Track it and Not now could never save it (titles cap at 200)
    if (active.some((h) => habitMatches(h, { ...[...events.values()][0]!, title }))) continue;
    const total = counts.reduce((a, b) => a + b, 0);
    if (
      !best ||
      counts.length > best.weeks ||
      (counts.length === best.weeks && total > best.events)
    ) {
      const mid = counts.length / 2;
      const median =
        counts.length % 2
          ? counts[(counts.length - 1) / 2]!
          : (counts[mid - 1]! + counts[mid]!) / 2;
      best = {
        key,
        title,
        weeks: counts.length,
        perWeek: Math.max(1, Math.round(median)),
        events: total,
      };
    }
  }
  if (!best) return null;
  const { events: _events, ...suggestion } = best;
  return suggestion;
}
