import { cosine, GUESS_CONFIG } from "@/modules/area-guess/domain";
import type { Instant } from "@/modules/shared/domain";

/** Words a reference carries that say nothing about which event ("the party", "go to gym"). */
const FILLER = new Set(["the", "a", "an", "my", "to", "go", "of", "at", "on", "in", "for", "with"]);

const words = (text: string) =>
  new Set(
    (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter(
      (w) => w.length > 1 && !FILLER.has(w),
    ),
  );

/**
 * The candidate a reference like "the party" means: the most shared title words, the soonest on a
 * tie; else the closest title by meaning (precomputed `vectors`) at `GUESS_CONFIG.unsure` or above.
 * Ids are the caller's: Ask Orbit passes calendar item keys, so one occurrence of a series matches.
 */
export function matchEvent<Id extends string>(
  ref: string,
  candidates: readonly { id: Id; title: string; start: Instant }[],
  vectors?: { ref: number[]; titles: ReadonlyMap<Id, number[]> },
): Id | null {
  const asked = words(ref);
  const best = (score: (c: (typeof candidates)[number]) => number, min: number) =>
    candidates
      .map((c) => ({ c, score: score(c) }))
      .filter((x) => x.score >= min)
      .sort((a, b) => b.score - a.score || Date.parse(a.c.start) - Date.parse(b.c.start))[0]?.c
      .id ?? null;
  const shared = (c: (typeof candidates)[number]) =>
    [...words(c.title)].filter((w) => asked.has(w)).length;
  return (
    best(shared, 1) ??
    (vectors
      ? best((c) => {
          const v = vectors.titles.get(c.id);
          return v ? cosine(vectors.ref, v) : -1;
        }, GUESS_CONFIG.unsure)
      : null)
  );
}
