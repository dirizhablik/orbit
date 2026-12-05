import { describe, expect, it } from "vitest";
import { readAll } from "@/infrastructure/db/synced-item-repository";

describe("readAll", () => {
  it("reads every row when the server caps pages below the requested size", async () => {
    const table = Array.from({ length: 2500 }, (_, i) => i);
    const calls: Array<[number, number]> = [];
    const rows = await readAll("t read", async (from, to) => {
      calls.push([from, to]);
      // A hosted max_rows of 700: the server returns fewer rows than asked for.
      return { data: table.slice(from, Math.min(to + 1, from + 700)), error: null };
    });
    expect(rows).toEqual(table);
    expect(calls.map(([from]) => from)).toEqual([0, 700, 1400, 2100, 2500]);
  });

  it("throws a storage error carrying only the code", async () => {
    await expect(
      readAll("t read", async () => ({ data: null, error: { code: "57014" } })),
    ).rejects.toThrow("t read failed: 57014");
  });
});
