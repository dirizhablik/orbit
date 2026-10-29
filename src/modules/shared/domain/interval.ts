import type { InstantRange } from "./time";

/** Half-open overlap test: `[a.start, a.end)` and `[b.start, b.end)` share any instant. */
export function rangesOverlap(a: InstantRange, b: InstantRange): boolean {
  return Date.parse(a.start) < Date.parse(b.end) && Date.parse(b.start) < Date.parse(a.end);
}

/** Minutes of overlap between two ranges; 0 when they only touch or are disjoint. */
export function overlapMinutes(a: InstantRange, b: InstantRange): number {
  const start = Math.max(Date.parse(a.start), Date.parse(b.start));
  const end = Math.min(Date.parse(a.end), Date.parse(b.end));
  return end > start ? Math.floor((end - start) / 60_000) : 0;
}

/**
 * Returns index pairs of ranges that overlap. O(n log n) sweep; the input
 * order is preserved in the reported indices.
 */
export function findOverlappingPairs(ranges: readonly InstantRange[]): Array<[number, number]> {
  const order = ranges
    .map((range, index) => ({ index, start: Date.parse(range.start), end: Date.parse(range.end) }))
    .sort((x, y) => x.start - y.start || x.end - y.end);

  const pairs: Array<[number, number]> = [];
  let active: typeof order = [];

  for (const current of order) {
    active = active.filter((other) => other.end > current.start);
    for (const other of active) {
      pairs.push(
        other.index < current.index ? [other.index, current.index] : [current.index, other.index],
      );
    }
    active.push(current);
  }

  return pairs.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
}
