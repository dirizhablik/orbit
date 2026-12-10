import { beforeEach, describe, expect, it } from "vitest";
import { eatMeal, moveMeal, resetMeal, skipMeal, undoMeal } from "@/modules/basics/application";
import type { Actor } from "@/modules/shared/application";
import type { LocalDate, UserId } from "@/modules/shared/domain";
import { BOB } from "../fixtures";
import { FakeBasicsRepository, USER_ID } from "./fakes";

const actor: Actor = { kind: "user", userId: USER_ID };
const key = { date: "2026-12-09" as LocalDate, meal: "lunch" as const };
let deps: { basics: FakeBasicsRepository };
beforeEach(() => {
  deps = { basics: new FakeBasicsRepository() };
});
const rows = () => deps.basics.rows.map(({ ownerId: _o, ...o }) => o);
const code = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code?: string }) => e.code,
  );

describe("meal changes", () => {
  it("move then undo leaves no row", async () => {
    const { undo } = await moveMeal(actor, { ...key, minute: 800 }, deps);
    expect(rows()).toEqual([{ ...key, skipped: false, movedMinute: 800 }]);
    await undoMeal(actor, undo, deps);
    expect(rows()).toEqual([]);
  });

  it("skip on a moved row keeps the move, and undo restores the moved row", async () => {
    await moveMeal(actor, { ...key, minute: 800 }, deps);
    const { undo } = await skipMeal(actor, key, deps);
    expect(rows()).toEqual([{ ...key, skipped: true, movedMinute: 800 }]);
    await undoMeal(actor, undo, deps);
    expect(rows()).toEqual([{ ...key, skipped: false, movedMinute: 800 }]);
  });

  it("eat clears a skip; undo skips again", async () => {
    await skipMeal(actor, key, deps);
    const { undo } = await eatMeal(actor, key, deps);
    expect(rows()).toEqual([]);
    await undoMeal(actor, undo, deps);
    expect(rows()).toEqual([{ ...key, skipped: true, movedMinute: null }]);
  });

  it("eat on a skipped, moved meal clears the skip and keeps the move; undo skips again", async () => {
    await moveMeal(actor, { ...key, minute: 800 }, deps);
    await skipMeal(actor, key, deps);
    const { undo } = await eatMeal(actor, key, deps);
    expect(rows()).toEqual([{ ...key, skipped: false, movedMinute: 800 }]);
    await undoMeal(actor, undo, deps);
    expect(rows()).toEqual([{ ...key, skipped: true, movedMinute: 800 }]);
  });

  it("reset clears the move; a skipped meal stays skipped", async () => {
    await moveMeal(actor, { ...key, minute: 800 }, deps);
    await resetMeal(actor, key, deps);
    expect(rows()).toEqual([]);
    await skipMeal(actor, key, deps);
    await moveMeal(actor, { ...key, minute: 805 }, deps);
    await resetMeal(actor, key, deps);
    expect(rows()).toEqual([{ ...key, skipped: true, movedMinute: null }]);
  });

  it("accepts a minute off the 15-minute grid, refuses one outside the day", async () => {
    await moveMeal(actor, { ...key, minute: 1439 }, deps);
    expect(await code(moveMeal(actor, { ...key, minute: 1440 }, deps))).toBe("validation_failed");
    expect(await code(moveMeal(actor, { ...key, minute: 1.5 }, deps))).toBe("validation_failed");
    expect(await code(skipMeal(actor, { ...key, meal: "snack" }, deps))).toBe("validation_failed");
  });

  it("refuses a forged or mismatched undo, and signed-out calls", async () => {
    const bad = { ...key, previous: { ...key, meal: "dinner", skipped: true, movedMinute: null } };
    expect(await code(undoMeal(actor, bad, deps))).toBe("validation_failed");
    const empty = { ...key, previous: { ...key, skipped: false, movedMinute: null } };
    expect(await code(undoMeal(actor, empty, deps))).toBe("validation_failed");
    expect(await code(skipMeal(null, key, deps))).toBe("unauthenticated");
  });

  it("only touches the actor's own rows", async () => {
    deps.basics.rows.push({ ...key, skipped: true, movedMinute: null, ownerId: BOB as UserId });
    await eatMeal(actor, key, deps);
    expect(deps.basics.rows).toHaveLength(1);
  });
});
