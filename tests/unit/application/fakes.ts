import type { BasicsRepository, PlaceRepository } from "@/modules/basics/application/ports";
import type {
  BasicOverride,
  Place,
  PlaceWalk,
  Routine,
  SleepOverride,
} from "@/modules/basics/domain";
import type { HabitFields, HabitRepository } from "@/modules/habits/application/ports";
import type { Habit, HabitCheckoff } from "@/modules/habits/domain";
import type {
  ChecklistRepository,
  LifeAreaRepository,
  PeopleRepository,
} from "@/modules/life-areas/application/life-area-repository";
import type {
  ChecklistItem,
  LifeArea,
  LifeAreaTemplate,
  Person,
} from "@/modules/life-areas/domain";
import type {
  ProfilePatch,
  ProfileRepository,
} from "@/modules/profile/application/profile-repository";
import { UserProfileSchema, type UserProfile } from "@/modules/profile/domain";
import {
  DomainError,
  type ChecklistItemId,
  type HabitId,
  type Instant,
  type LifeAreaId,
  type LocalDate,
  type PersonId,
  type TaskId,
  type UserId,
} from "@/modules/shared/domain";
import type { TaskChanges, TaskRepository } from "@/modules/tasks/application/task-repository";
import { isOpenTask, type RestorableTask, type Task } from "@/modules/tasks/domain";

export const USER_ID = "8b0a4c3e-2f5b-4f3e-9b1a-1d2c3e4f5a6b" as UserId;
export const NOW = "2026-12-04T10:00:00Z" as Instant;

export function newProfile(overrides: Partial<UserProfile> = {}): UserProfile {
  return UserProfileSchema.parse({
    id: USER_ID,
    displayName: "Sam",
    timeZone: "UTC",
    preferences: {},
    onboardingStatus: "not_started",
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  });
}

export class FakeProfileRepository implements ProfileRepository {
  constructor(private profile: UserProfile | null = newProfile()) {}

  async get(userId: UserId): Promise<UserProfile | null> {
    return this.profile?.id === userId ? this.profile : null;
  }

  async update(userId: UserId, patch: ProfilePatch): Promise<UserProfile> {
    if (this.profile?.id !== userId) throw new DomainError("not_found", "Profile not found");
    const { preferences, ...rest } = patch;
    this.profile = {
      ...this.profile,
      ...rest,
      preferences: { ...this.profile.preferences, ...preferences },
    };
    return this.profile;
  }
}

export class FakeLifeAreaRepository implements LifeAreaRepository {
  rows: LifeArea[] = [];

  async list(ownerId: UserId): Promise<LifeArea[]> {
    return this.rows.filter((a) => a.ownerId === ownerId);
  }

  async insertMany(
    ownerId: UserId,
    areas: readonly LifeAreaTemplate[],
    now: Instant,
  ): Promise<void> {
    areas.forEach((area, index) => {
      const taken = this.rows.some(
        (r) =>
          r.ownerId === ownerId &&
          r.archivedAt === null &&
          r.name.toLowerCase() === area.name.toLowerCase(),
      );
      if (taken) return;
      this.rows.push({
        ...area,
        id: crypto.randomUUID() as LifeArea["id"],
        ownerId,
        description: null,
        counts: true,
        sortOrder: index,
        archivedAt: null,
        createdAt: now,
        updatedAt: now,
      });
    });
  }

  async insert(
    ownerId: UserId,
    area: { name: string; color: string; kind: "custom"; weight: 5; sortOrder: number },
    now: Instant,
  ): Promise<LifeArea> {
    const row = {
      ...area,
      id: crypto.randomUUID() as LifeArea["id"],
      ownerId,
      description: null,
      counts: true,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.rows.push(row);
    return row;
  }

  async update(
    ownerId: UserId,
    id: LifeArea["id"],
    fields: { name?: string; color?: string; counts?: boolean },
  ) {
    const row = this.rows.find((r) => r.ownerId === ownerId && r.id === id);
    if (row) Object.assign(row, fields);
  }

  async archive(ownerId: UserId, id: LifeArea["id"], now: Instant) {
    const row = this.rows.find((r) => r.ownerId === ownerId && r.id === id);
    if (row) Object.assign(row, { archivedAt: now, updatedAt: now });
  }
}

type OwnedTask = Task & { ownerId: UserId };

export class FakeTaskRepository implements TaskRepository {
  rows: OwnedTask[] = [];

  newId(): TaskId {
    return crypto.randomUUID() as TaskId;
  }

  async get(ownerId: UserId, id: TaskId): Promise<Task | null> {
    const row = this.rows.find((t) => t.ownerId === ownerId && t.id === id);
    return row ? { ...row } : null; // a copy, like a database read
  }

  async listOpen(ownerId: UserId): Promise<Task[]> {
    return this.rows.filter((t) => t.ownerId === ownerId && isOpenTask(t));
  }

  async listCompletedSince(ownerId: UserId, since: Instant): Promise<Task[]> {
    return this.rows.filter(
      (t) =>
        t.ownerId === ownerId &&
        t.status === "done" &&
        t.completedAt !== null &&
        Date.parse(t.completedAt) >= Date.parse(since),
    );
  }

  async insert(ownerId: UserId, task: RestorableTask & { source: "orbit" }): Promise<void> {
    if (this.rows.some((t) => t.id === task.id)) throw new DomainError("conflict", "Duplicate");
    this.rows.push({
      ...task,
      ownerId,
      calendarSourceId: null,
      externalId: null,
      block: null,
    });
  }

  async update(ownerId: UserId, id: TaskId, fields: TaskChanges): Promise<void> {
    const row = this.rows.find((t) => t.ownerId === ownerId && t.id === id);
    if (!row) throw new DomainError("not_found", "Task not found");
    Object.assign(row, fields);
  }

  async remove(ownerId: UserId, id: TaskId): Promise<void> {
    const before = this.rows.length;
    this.rows = this.rows.filter((t) => !(t.ownerId === ownerId && t.id === id));
    if (this.rows.length === before) throw new DomainError("not_found", "Task not found");
  }
}

/** Routine and overrides in memory; the overrides' primary key is (owner, date, meal). */
export class FakeBasicsRepository implements BasicsRepository {
  routines = new Map<UserId, Routine>();
  rows: (BasicOverride & { ownerId: UserId })[] = [];

  routine = {
    get: async (userId: UserId) => this.routines.get(userId) ?? null,
    save: async (userId: UserId, routine: Routine) => void this.routines.set(userId, routine),
  };
  overrides = {
    list: async (userId: UserId, range: { from: string; to: string }) =>
      this.rows
        .filter((r) => r.ownerId === userId && r.date >= range.from && r.date < range.to)
        .map(({ ownerId: _owner, ...o }) => ({ ...o })),
    set: async (userId: UserId, o: BasicOverride) => {
      await this.overrides.clear(userId, o.date, o.meal);
      this.rows.push({ ...o, ownerId: userId });
    },
    clear: async (userId: UserId, date: string, meal: string) => {
      this.rows = this.rows.filter(
        (r) => !(r.ownerId === userId && r.date === date && r.meal === meal),
      );
    },
    listAll: async (userId: UserId) =>
      this.rows.filter((r) => r.ownerId === userId).map(({ ownerId: _owner, ...o }) => ({ ...o })),
  };
  sleepRows: (SleepOverride & { ownerId: UserId })[] = [];
  sleep = {
    list: async (userId: UserId, range: { from: string; to: string }) =>
      this.sleepRows
        .filter((r) => r.ownerId === userId && r.night >= range.from && r.night < range.to)
        .map(({ ownerId: _owner, ...o }) => ({ ...o })),
    set: async (userId: UserId, o: SleepOverride) => {
      await this.sleep.clear(userId, o.night);
      this.sleepRows.push({ ...o, ownerId: userId });
    },
    clear: async (userId: UserId, night: string) => {
      this.sleepRows = this.sleepRows.filter((r) => !(r.ownerId === userId && r.night === night));
    },
    listAll: async (userId: UserId) =>
      this.sleepRows
        .filter((r) => r.ownerId === userId)
        .map(({ ownerId: _owner, ...o }) => ({ ...o })),
  };
  dismissals = {
    list: async () => [],
    add: async () => {},
    listAll: async () => [],
  };
  log: BasicsRepository["log"] = {
    add: async () => {},
    listAll: async () => [],
    listSince: async () => [],
  };
}

/** Only what the scheduling tests need: read-only places and walks. */
export class FakePlaceRepository implements PlaceRepository {
  places: Place[] = [];
  walkRows: PlaceWalk[] = [];
  async list() {
    return this.places;
  }
  async walks() {
    return this.walkRows;
  }
  async upsertSeen(): Promise<void> {}
  async rename(): Promise<void> {}
  async setHome(): Promise<void> {}
  stored: Array<{ a: string; b: string; minutes: number; source: string }> = [];
  coords: Array<[string, number, number]> = [];
  async setWalk(_u: unknown, a: string, b: string, minutes: number, source: string) {
    this.stored.push({ a, b, minutes, source });
  }
  async setCoordinates(_u: unknown, id: string, lat: number, lng: number) {
    this.coords.push([id, lat, lng]);
  }
  marked: string[] = [];
  async markGeocoded(_u: unknown, id: string) {
    this.marked.push(id);
  }
}

export class FakeHabitRepository implements HabitRepository {
  rows: (Habit & { ownerId: UserId })[] = [];
  checks: (HabitCheckoff & { ownerId: UserId })[] = [];

  async list(userId: UserId): Promise<Habit[]> {
    return this.rows.filter((h) => h.ownerId === userId);
  }

  async get(userId: UserId, id: HabitId): Promise<Habit | null> {
    const row = this.rows.find((h) => h.ownerId === userId && h.id === id);
    return row ? { ...row } : null;
  }

  async insert(userId: UserId, habit: Omit<Habit, "id" | "createdAt">, now: Instant) {
    const row = { ...habit, id: crypto.randomUUID() as HabitId, createdAt: now, ownerId: userId };
    this.rows.push(row);
    return row;
  }

  async update(userId: UserId, id: HabitId, fields: HabitFields) {
    const row = this.rows.find((h) => h.ownerId === userId && h.id === id);
    if (row) Object.assign(row, fields);
  }

  async remove(userId: UserId, id: HabitId) {
    this.rows = this.rows.filter((h) => !(h.ownerId === userId && h.id === id));
    this.checks = this.checks.filter((c) => !(c.ownerId === userId && c.habitId === id)); // cascade
  }

  async checkoffs(userId: UserId, range: { from: LocalDate; to: LocalDate }) {
    return this.checks
      .filter((c) => c.ownerId === userId && c.date >= range.from && c.date <= range.to)
      .map(({ habitId, date }) => ({ habitId, date }));
  }

  async addCheckoff(userId: UserId, habitId: HabitId, date: LocalDate) {
    if (
      !this.checks.some((c) => c.ownerId === userId && c.habitId === habitId && c.date === date)
    ) {
      this.checks.push({ ownerId: userId, habitId, date });
    }
  }

  async removeCheckoff(userId: UserId, habitId: HabitId, date: LocalDate) {
    this.checks = this.checks.filter(
      (c) => !(c.ownerId === userId && c.habitId === habitId && c.date === date),
    );
  }

  async listAllCheckoffs(userId: UserId) {
    return this.checks
      .filter((c) => c.ownerId === userId)
      .map(({ habitId, date }) => ({ habitId, date }));
  }
}

export class FakePeopleRepository implements PeopleRepository {
  rows: (Person & { ownerId: UserId })[] = [];

  async list(userId: UserId): Promise<Person[]> {
    return this.rows.filter((p) => p.ownerId === userId);
  }

  async insert(userId: UserId, person: Omit<Person, "id" | "createdAt">, now: Instant) {
    const row = { ...person, id: crypto.randomUUID() as PersonId, createdAt: now, ownerId: userId };
    this.rows.push(row);
    return row;
  }

  async update(
    userId: UserId,
    id: PersonId,
    fields: Partial<Pick<Person, "name" | "everyDays" | "lastSeenOn">>,
  ) {
    const row = this.rows.find((p) => p.ownerId === userId && p.id === id);
    if (row) Object.assign(row, fields);
  }

  async remove(userId: UserId, id: PersonId) {
    this.rows = this.rows.filter((p) => !(p.ownerId === userId && p.id === id));
  }
}

export class FakeChecklistRepository implements ChecklistRepository {
  rows: (ChecklistItem & { ownerId: UserId })[] = [];

  async list(userId: UserId): Promise<ChecklistItem[]> {
    return this.rows.filter((i) => i.ownerId === userId).sort((a, b) => a.sortOrder - b.sortOrder);
  }

  async insert(userId: UserId, item: Omit<ChecklistItem, "id">, _now: Instant) {
    const row = { ...item, id: crypto.randomUUID() as ChecklistItemId, ownerId: userId };
    this.rows.push(row);
    return row;
  }

  async update(
    userId: UserId,
    id: ChecklistItemId,
    fields: Partial<Pick<ChecklistItem, "text" | "done">>,
  ) {
    const row = this.rows.find((i) => i.ownerId === userId && i.id === id);
    if (row) Object.assign(row, fields);
  }

  async remove(userId: UserId, id: ChecklistItemId) {
    this.rows = this.rows.filter((i) => !(i.ownerId === userId && i.id === id));
  }

  async removeDone(userId: UserId, areaId: LifeAreaId) {
    this.rows = this.rows.filter(
      (i) => !(i.ownerId === userId && i.lifeAreaId === areaId && i.done),
    );
  }

  async reorder(userId: UserId, areaId: LifeAreaId, ids: ChecklistItemId[]) {
    ids.forEach((id, index) => {
      const row = this.rows.find(
        (i) => i.ownerId === userId && i.lifeAreaId === areaId && i.id === id,
      );
      if (row) row.sortOrder = index;
    });
  }
}
