import { extrasFor } from "@/modules/events/domain/edit";
import { resolveAreaId } from "@/modules/integrations/domain/areas";
import { nameMatches } from "@/modules/insights/domain/people";
import { normalizeTitle } from "@/modules/insights/domain/track";
import type { LifeArea } from "@/modules/life-areas/domain/life-area";
import type { Person } from "@/modules/life-areas/domain/person";
import type { LifeAreaId } from "@/modules/shared/domain";

/**
 * Similarity bars. A vote from an example is judged against `confident`/`unsure`; a vote from an
 * area's name vector against `areaName` (names are a much weaker signal, see docs/decisions/2026-12-embedder.md).
 */
export const GUESS_CONFIG = {
  confident: 0.6,
  unsure: 0.4,
  alsoMargin: 0.05,
  areaName: { confident: 0.4, unsure: 0.3 },
} as const;

/** `lifeAreaId: null` means the user answered "no area". */
export type AreaExample = {
  title: string;
  lifeAreaId: LifeAreaId | null;
  alsoLifeAreaIds: readonly LifeAreaId[];
  vector: readonly number[];
};

export type GuessState = "confident" | "unsure" | "none";
export type AreaGuess = {
  lifeAreaId: LifeAreaId | null;
  /** An exact example brings back all its active extras; every other path gives at most one. */
  alsoLifeAreaIds: readonly LifeAreaId[];
  /** null: not guessed yet (the embedder was down), so a later backfill tries again. */
  guess: GuessState | null;
};

export function cosine(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * (b[i] ?? 0);
    na += a[i]! ** 2;
    nb += (b[i] ?? 0) ** 2;
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

type Vote = { id: LifeAreaId; sim: number; state: GuessState };
const RANK: Record<GuessState, number> = { none: 0, unsure: 1, confident: 2 };

function stateOf(sim: number, bars: { confident: number; unsure: number }): GuessState {
  return sim >= bars.confident ? "confident" : sim >= bars.unsure ? "unsure" : "none";
}

/** Each area's best vote, best first. An example vote uses the example bars, a name vote the area-name bars. */
function rankByMeaning(
  titleVector: readonly number[],
  areas: readonly LifeArea[],
  areaVectors: ReadonlyMap<LifeAreaId, readonly number[]>,
  examples: readonly AreaExample[],
): Vote[] {
  const active = new Set(areas.map((a) => a.id));
  const best = new Map<LifeAreaId, Vote>();
  const vote = (
    id: LifeAreaId | null,
    sim: number,
    bars: { confident: number; unsure: number },
  ) => {
    if (!id || !active.has(id)) return;
    const next = { id, sim, state: stateOf(sim, bars) };
    const prev = best.get(id);
    if (
      !prev ||
      RANK[next.state] > RANK[prev.state] ||
      (next.state === prev.state && sim > prev.sim)
    )
      best.set(id, next);
  };
  for (const e of examples) {
    const sim = cosine(titleVector, e.vector);
    vote(e.lifeAreaId, sim, GUESS_CONFIG);
    for (const id of e.alsoLifeAreaIds) vote(id, sim, GUESS_CONFIG);
  }
  for (const a of areas) {
    const v = areaVectors.get(a.id);
    if (v) vote(a.id, cosine(titleVector, v), GUESS_CONFIG.areaName);
  }
  return [...best.values()].sort((a, b) => RANK[b.state] - RANK[a.state] || b.sim - a.sim);
}

/**
 * Guess an event's primary and "also" area (spec §4): exact example, calendar default, People,
 * meaning, then keywords (only when the user has no examples). `examples` are newest first.
 */
export function guessAreas(input: {
  title: string;
  titleVector: readonly number[] | null;
  defaultLifeAreaId: LifeAreaId | null;
  areas: readonly LifeArea[];
  areaVectors: ReadonlyMap<LifeAreaId, readonly number[]>;
  examples: readonly AreaExample[];
  people: readonly Person[];
}): AreaGuess {
  const areas = input.areas.filter((a) => a.archivedAt === null);
  const isActive = (id: LifeAreaId | null): id is LifeAreaId => areas.some((a) => a.id === id);
  const norm = normalizeTitle(input.title);

  // 1. An exact example wins; one pointing at an archived area is ignored.
  const exact = input.examples.find(
    (e) => normalizeTitle(e.title) === norm && (e.lifeAreaId === null || isActive(e.lifeAreaId)),
  );
  if (exact) {
    return {
      lifeAreaId: exact.lifeAreaId,
      alsoLifeAreaIds: extrasFor(exact.lifeAreaId, exact.alsoLifeAreaIds.filter(isActive)),
      guess: "confident",
    };
  }

  let primary: LifeAreaId | null = null;
  let also: LifeAreaId | null = null;
  let guess: GuessState = "none";

  // 2. The calendar's default is primary and can't be replaced.
  if (isActive(input.defaultLifeAreaId)) {
    primary = input.defaultLifeAreaId;
    guess = "confident";
  }

  // 3. A person named in the title: their area is primary if none yet, else "also".
  const person = input.people.find(
    (p) => isActive(p.lifeAreaId) && nameMatches(input.title, p.name),
  );
  if (person) {
    if (primary === null) {
      primary = person.lifeAreaId;
      guess = "confident";
    } else if (person.lifeAreaId !== primary) also = person.lifeAreaId;
  }

  // 4. Meaning (skipped when the embedder is unavailable).
  if (input.titleVector && input.titleVector.length > 0) {
    const ranked = rankByMeaning(input.titleVector, areas, input.areaVectors, input.examples);
    if (primary === null) {
      const [top, second] = ranked;
      if (top && top.state !== "none") {
        primary = top.id;
        guess = top.state;
        // Raw sims are compared even across vote types (example vs area name): intended, the margin is a closeness check.
        if (second && second.state !== "none" && top.sim - second.sim <= GUESS_CONFIG.alsoMargin)
          also = second.id;
      }
    } else if (also === null) {
      also = ranked.find((v) => v.id !== primary && v.state === "confident")?.id ?? null;
    }
  }

  // 5. Keywords, only before the user has taught Orbit anything. A match is silent (confident).
  if (primary === null && input.examples.length === 0) {
    primary = resolveAreaId(input.title, { defaultLifeAreaId: null }, areas);
    if (primary) guess = "confident";
  }

  return primary === null
    ? { lifeAreaId: null, alsoLifeAreaIds: [], guess: "none" }
    : { lifeAreaId: primary, alsoLifeAreaIds: extrasFor(primary, also ? [also] : []), guess };
}
