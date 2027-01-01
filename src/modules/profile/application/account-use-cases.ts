import {
  revokeAllConnections,
  type RevokeDeps,
} from "@/modules/integrations/application/disconnect";
import type { IntegrationDeps } from "@/modules/integrations/application/ports";
import type { CalendarSource, Connection, ListedImport } from "@/modules/integrations/domain";
import type {
  BasicsRepository,
  PlaceRepository,
  SuggestionLogRow,
} from "@/modules/basics/application/ports";
import type {
  BasicOverride,
  Place,
  PlaceWalk,
  Routine,
  SleepOverride,
} from "@/modules/basics/domain";
import type { Task } from "@/modules/tasks/domain";
import type { StoredEvent } from "@/modules/events/domain/stored-event";
import type {
  ChecklistRepository,
  LifeAreaRepository,
  PeopleRepository,
} from "@/modules/life-areas/application/life-area-repository";
import type { ChecklistItem, LifeArea, Person } from "@/modules/life-areas/domain";
import type { HabitRepository } from "@/modules/habits/application/ports";
import type { Habit, HabitCheckoff } from "@/modules/habits/domain";
import type { AreaExampleRepository } from "@/modules/area-guess/application/ports";
import type { AreaExample } from "@/modules/area-guess/domain";
import type { AskChatRepository } from "@/modules/assistant/application/ports";
import type { SavedAnswer } from "@/modules/assistant/domain";
import type { HiddenSuggestionRepository } from "@/modules/insights/application/ports";
import { requireActor, type Actor } from "@/modules/shared/application";
import { DomainError, type Instant, type LocalDate } from "@/modules/shared/domain";
import type { UserProfile } from "../domain";
import type { AccountDeleter } from "./account-deleter";
import type { ProfileRepository } from "./profile-repository";
import { getProfile } from "./use-cases";

/** Sync cursors, etags, leases, secrets and the account label stay out. */
export interface AccountExport {
  exportedAt: Instant;
  profile: UserProfile;
  lifeAreas: LifeArea[];
  connections: Pick<Connection, "provider" | "status" | "lastSyncedAt">[];
  calendarSources: Omit<CalendarSource, "syncToken" | "etag">[];
  /** Orbit's own events; a series' `rule` is the domain object, not the stored RRULE line. */
  events: StoredEvent[];
  /** Ids and calendar names only: where each event came from. */
  imports: ListedImport[];
  tasks: Task[];
  /** Null until the student saves one (then the defaults apply). */
  routine: Routine | null;
  places: Place[];
  placeWalks: PlaceWalk[];
  basicOverrides: BasicOverride[];
  sleepOverrides: SleepOverride[];
  noticeDismissals: Array<{ noticeId: string; date: LocalDate }>;
  /** What the student did with suggestions; never titles or other content. */
  suggestionLog: SuggestionLogRow[];
  habits: Habit[];
  habitCheckoffs: HabitCheckoff[];
  people: Person[];
  checklistItems: ChecklistItem[];
  /** Keys of suggestions hidden for good; a key holds the normalized title: personal content. */
  hiddenSuggestions: Array<{ key: string; createdAt: Instant }>;
  /** Titles the student sorted by hand: personal content. The local embedding vectors stay out. */
  areaExamples: Omit<AreaExample, "vector">[];
  /** The saved Ask Orbit chat, oldest first: questions and answers are personal content. */
  askChat: { question: string; answer: SavedAnswer; createdAt: Instant }[];
}

export async function exportAccountData(
  actor: Actor | null,
  deps: {
    profiles: ProfileRepository;
    areas: LifeAreaRepository;
    basics: BasicsRepository;
    places: PlaceRepository;
    habits: HabitRepository;
    people: PeopleRepository;
    checklist: ChecklistRepository;
    hidden: HiddenSuggestionRepository;
    examples: AreaExampleRepository;
    chat: Pick<AskChatRepository, "listAll">;
  } & Pick<IntegrationDeps, "connections" | "sources" | "items" | "events" | "imports">,
  now: Instant,
): Promise<AccountExport> {
  const { userId } = requireActor(actor);
  const profile = await getProfile(actor, deps);
  const [
    lifeAreas,
    connections,
    sources,
    items,
    events,
    imports,
    routine,
    places,
    placeWalks,
    basicOverrides,
    sleepOverrides,
    noticeDismissals,
    suggestionLog,
    habits,
    habitCheckoffs,
    people,
    checklistItems,
    hiddenSuggestions,
    areaExamples,
    chatTurns,
  ] = await Promise.all([
    deps.areas.list(userId),
    deps.connections.list(userId),
    deps.sources.list(userId),
    deps.items.listAll(userId),
    deps.events.listAll(userId),
    deps.imports.listAll(userId),
    deps.basics.routine.get(userId),
    deps.places.list(userId),
    deps.places.walks(userId),
    deps.basics.overrides.listAll(userId),
    deps.basics.sleep.listAll(userId),
    deps.basics.dismissals.listAll(userId),
    deps.basics.log.listAll(userId),
    deps.habits.list(userId),
    deps.habits.listAllCheckoffs(userId),
    deps.people.list(userId),
    deps.checklist.list(userId),
    deps.hidden.listAll(userId),
    deps.examples.listAll(userId),
    deps.chat.listAll(userId),
  ]);
  return {
    exportedAt: now,
    profile,
    lifeAreas,
    connections: connections.map(({ provider, status, lastSyncedAt }) => ({
      provider,
      status,
      lastSyncedAt,
    })),
    calendarSources: sources.map(({ syncToken: _token, etag: _etag, ...source }) => source),
    events,
    imports,
    tasks: items.tasks,
    routine,
    places,
    placeWalks,
    basicOverrides,
    sleepOverrides,
    noticeDismissals,
    suggestionLog,
    habits,
    habitCheckoffs,
    people,
    checklistItems,
    hiddenSuggestions,
    areaExamples,
    askChat: chatTurns.map(({ question, answer, createdAt }) => ({ question, answer, createdAt })),
  };
}

/**
 * Always deletes the actor; the target never comes from input. Revokes Google access first;
 * a revoke failure is logged by code and never blocks the deletion. `integrations` is null
 * when the server can't read stored tokens (no encryption key), so there is nothing to revoke.
 */
export async function deleteAccount(
  actor: Actor | null,
  confirmation: unknown,
  deps: { deleter: AccountDeleter; integrations: RevokeDeps | null },
  log: (code: string) => void,
): Promise<void> {
  const { userId } = requireActor(actor);
  if (typeof confirmation !== "string" || confirmation.trim().toLowerCase() !== "delete")
    throw new DomainError("validation_failed", "Type delete to confirm");
  if (deps.integrations) {
    try {
      await revokeAllConnections(userId, deps.integrations, log);
    } catch (error) {
      log(error instanceof DomainError ? error.code : "revoke_failed");
    }
  }
  await deps.deleter.deleteUser(userId);
}
