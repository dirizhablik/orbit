import { describe, expect, it } from "vitest";
import { cosine, guessAreas, type AreaExample } from "@/modules/area-guess/domain";
import { LifeAreaIdSchema, PersonIdSchema } from "@/modules/shared/domain";
import type { Person } from "@/modules/life-areas/domain/person";
import { instant, makeArea } from "../fixtures";

const id = (n: number) => LifeAreaIdSchema.parse(`00000000-0000-4000-8000-00000000000${n}`);
const GYM = makeArea({ id: id(1), name: "Gym", kind: "fitness", sortOrder: 0 });
const SCHOOL = makeArea({ id: id(2), name: "School", kind: "academics", sortOrder: 1 });
const FRIENDS = makeArea({ id: id(3), name: "Friends", kind: "relationships", sortOrder: 2 });
const areas = [GYM, SCHOOL, FRIENDS];

// unit vector at angle: cosine between two of them is the cosine of the angle gap
const at = (deg: number) => [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180), 0];
const ex = (
  title: string,
  lifeAreaId: AreaExample["lifeAreaId"],
  vector = at(0),
  also: AreaExample["lifeAreaId"] = null,
): AreaExample => ({
  title,
  lifeAreaId,
  alsoLifeAreaIds: also ? [also] : [],
  vector,
});
const person = (name: string, lifeAreaId = FRIENDS.id): Person => ({
  id: PersonIdSchema.parse("00000000-0000-4000-8000-0000000000a1"),
  lifeAreaId,
  name,
  everyDays: 7,
  lastSeenOn: null,
  createdAt: instant("2026-01-05T09:00:00Z"),
});
const base = {
  title: "Thing",
  titleVector: null,
  defaultLifeAreaId: null,
  areas,
  areaVectors: new Map(),
  examples: [],
  people: [],
};
const guess = (o: Partial<Parameters<typeof guessAreas>[0]>) => guessAreas({ ...base, ...o });

describe("cosine", () => {
  it("is 1 for equal, 0 for orthogonal and for a zero vector", () => {
    expect(cosine([1, 0], [2, 0])).toBeCloseTo(1);
    expect(cosine([1, 0], [0, 1])).toBeCloseTo(0);
    expect(cosine([0, 0], [1, 0])).toBe(0);
  });
});

describe("guessAreas", () => {
  it("an exact example (normalized) beats the default and meaning", () => {
    const r = guess({
      title: "Leg Day!",
      defaultLifeAreaId: SCHOOL.id,
      titleVector: at(0),
      examples: [ex("leg day", GYM.id, at(0), FRIENDS.id), ex("x", SCHOOL.id)],
    });
    expect(r).toEqual({ lifeAreaId: GYM.id, alsoLifeAreaIds: [FRIENDS.id], guess: "confident" });
  });
  it("an exact title brings back its main and all three extras, minus archived ones", () => {
    const [a, b, c] = [4, 5, 6].map((n) =>
      makeArea({ id: id(n), name: `Area ${n}`, sortOrder: n }),
    );
    const gone = {
      ...makeArea({ id: id(7), name: "Gone", sortOrder: 7 }),
      archivedAt: instant("2026-02-01T00:00:00Z"),
    };
    const r = guess({
      title: "Trip",
      areas: [GYM, a!, b!, c!, gone],
      examples: [{ ...ex("trip", GYM.id), alsoLifeAreaIds: [a!.id, b!.id, c!.id, gone.id] }],
    });
    expect(r).toEqual({
      lifeAreaId: GYM.id,
      alsoLifeAreaIds: [a!.id, b!.id, c!.id],
      guess: "confident",
    });
  });
  it("a similar title still guesses at most one extra", () => {
    const r = guess({
      title: "Leg day 2",
      titleVector: at(0),
      examples: [{ ...ex("leg day", GYM.id), alsoLifeAreaIds: [SCHOOL.id, FRIENDS.id] }],
    });
    expect(r.alsoLifeAreaIds.length).toBeLessThanOrEqual(1);
  });
  it("an exact example answered 'no area' gives none, confident", () => {
    expect(guess({ title: "Nap", examples: [ex("nap", null)], defaultLifeAreaId: GYM.id })).toEqual(
      { lifeAreaId: null, alsoLifeAreaIds: [], guess: "confident" },
    );
  });
  it("ignores examples and areas that are archived", () => {
    const archived = { ...GYM, archivedAt: instant("2026-02-01T00:00:00Z") };
    const r = guess({
      title: "Leg day",
      areas: [archived, SCHOOL],
      examples: [ex("leg day", GYM.id)],
      defaultLifeAreaId: GYM.id,
    });
    expect(r.lifeAreaId).toBeNull();
    expect(r.alsoLifeAreaIds).toEqual([]);
  });
  it("default stays primary; meaning only adds also", () => {
    const r = guess({
      defaultLifeAreaId: SCHOOL.id,
      titleVector: at(0),
      examples: [ex("a", GYM.id, at(10))],
    });
    expect(r).toEqual({ lifeAreaId: SCHOOL.id, alsoLifeAreaIds: [GYM.id], guess: "confident" });
  });
  it("an unsure second area next to a default primary gives no also", () => {
    const r = guess({
      defaultLifeAreaId: SCHOOL.id,
      titleVector: at(0),
      examples: [ex("a", GYM.id, at(60))],
    });
    expect(r).toEqual({ lifeAreaId: SCHOOL.id, alsoLifeAreaIds: [], guess: "confident" });
  });
  it("meaning never makes the default also", () => {
    const r = guess({
      defaultLifeAreaId: GYM.id,
      titleVector: at(0),
      examples: [ex("a", GYM.id, at(5))],
    });
    expect(r).toEqual({ lifeAreaId: GYM.id, alsoLifeAreaIds: [], guess: "confident" });
  });
  it("a person's area is primary when nothing else, also otherwise, never a duplicate", () => {
    expect(guess({ title: "Coffee with Sam", people: [person("Sam")] })).toMatchObject({
      lifeAreaId: FRIENDS.id,
      alsoLifeAreaIds: [],
    });
    expect(
      guess({ title: "Coffee with Sam", people: [person("Sam")], defaultLifeAreaId: SCHOOL.id }),
    ).toMatchObject({ lifeAreaId: SCHOOL.id, alsoLifeAreaIds: [FRIENDS.id] });
    expect(
      guess({ title: "Coffee with Sam", people: [person("Sam")], defaultLifeAreaId: FRIENDS.id }),
    ).toMatchObject({ lifeAreaId: FRIENDS.id, alsoLifeAreaIds: [] });
    expect(guess({ title: "Samurai film", people: [person("Sam")] }).lifeAreaId).toBeNull();
  });
  it("example votes: >= 0.6 confident, 0.4-0.6 unsure (best area), below none", () => {
    const run = (deg: number) =>
      guess({ titleVector: at(0), examples: [ex("a", GYM.id, at(deg))] });
    expect(run(40)).toEqual({ lifeAreaId: GYM.id, alsoLifeAreaIds: [], guess: "confident" }); // cos 0.77
    expect(run(60)).toMatchObject({ lifeAreaId: GYM.id, guess: "unsure" }); // cos 0.5
    expect(run(70)).toEqual({ lifeAreaId: null, alsoLifeAreaIds: [], guess: "none" }); // cos 0.34
  });
  it("area-name votes use the weaker bars: 0.44 confident, 0.35 unsure, 0.25 none", () => {
    const run = (sim: number) =>
      guess({
        titleVector: at(0),
        areaVectors: new Map([[GYM.id, at((Math.acos(sim) * 180) / Math.PI)]]),
      });
    expect(run(0.44)).toMatchObject({ lifeAreaId: GYM.id, guess: "confident" });
    expect(run(0.35)).toMatchObject({ lifeAreaId: GYM.id, guess: "unsure" });
    expect(run(0.25)).toMatchObject({ lifeAreaId: null, guess: "none" });
  });
  it("a second area within the margin becomes also; one outside it does not", () => {
    const near = guess({
      titleVector: at(0),
      examples: [ex("a", GYM.id, at(30)), ex("b", SCHOOL.id, at(32))],
    });
    expect(near).toMatchObject({ lifeAreaId: GYM.id, alsoLifeAreaIds: [SCHOOL.id] });
    const far = guess({
      titleVector: at(0),
      examples: [ex("a", GYM.id, at(30)), ex("b", SCHOOL.id, at(45))],
    });
    expect(far).toMatchObject({ lifeAreaId: GYM.id, alsoLifeAreaIds: [] });
  });
  it("a confident top takes an unsure second inside the margin as also", () => {
    const deg = (s: number) => (Math.acos(s) * 180) / Math.PI;
    const r = guess({
      titleVector: at(0),
      examples: [ex("a", GYM.id, at(deg(0.62))), ex("b", SCHOOL.id, at(deg(0.58)))],
    });
    expect(r).toEqual({ lifeAreaId: GYM.id, alsoLifeAreaIds: [SCHOOL.id], guess: "confident" });
  });
  it("compares raw sims across vote types: an area-name top and an example second", () => {
    const deg = (s: number) => (Math.acos(s) * 180) / Math.PI;
    const r = guess({
      titleVector: at(0),
      areaVectors: new Map([[GYM.id, at(deg(0.44))]]),
      examples: [ex("b", SCHOOL.id, at(deg(0.42)))],
    });
    expect(r).toMatchObject({ lifeAreaId: GYM.id, alsoLifeAreaIds: [SCHOOL.id] });
  });
  it("an example's own also area votes too", () => {
    const r = guess({ titleVector: at(0), examples: [ex("a", GYM.id, at(30), SCHOOL.id)] });
    expect(r.lifeAreaId).toBe(GYM.id);
    expect(r.alsoLifeAreaIds).toEqual([SCHOOL.id]);
  });
  it("keywords only when there are no examples", () => {
    expect(guess({ title: "Gym session" })).toEqual({
      lifeAreaId: GYM.id,
      alsoLifeAreaIds: [],
      guess: "confident",
    });
    expect(guess({ title: "Gym session", examples: [ex("zzz", SCHOOL.id)] }).lifeAreaId).toBeNull();
  });
  it("works without an embedder (empty or null vectors)", () => {
    expect(guess({ title: "Gym", defaultLifeAreaId: SCHOOL.id, titleVector: [] }).lifeAreaId).toBe(
      SCHOOL.id,
    );
    expect(guess({ title: "Coffee with Sam", people: [person("Sam")] }).lifeAreaId).toBe(
      FRIENDS.id,
    );
  });
});
