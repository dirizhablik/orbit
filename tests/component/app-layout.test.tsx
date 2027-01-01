import { isValidElement, type ReactElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { LifeArea } from "@/modules/life-areas/domain";

const AREAS = [{ id: "a1", name: "Health", archivedAt: null }] as unknown as LifeArea[];

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
}));
vi.mock("@/app/(app)/data", () => ({
  isSignedIn: async () => true,
  loadProfileOrSignIn: async () => ({
    timeZone: "America/New_York",
    preferences: { weekStartsOn: "sunday", timeFormat: "24h" },
  }),
  loadLifeAreas: async () => AREAS,
  loadProfile: vi.fn(),
  loadInboxCount: vi.fn(),
}));
vi.mock("@/app/(app)/event-action", () => ({
  createEventAction: vi.fn(),
  updateEventAction: vi.fn(),
  deleteEventAction: vi.fn(),
  undoEventAction: vi.fn(),
  answerAreaAction: vi.fn(),
}));
vi.mock("@/app/(app)/task-action", () => ({
  addTaskAction: vi.fn(),
  updateTaskAction: vi.fn(),
  setTaskDoneAction: vi.fn(),
  deleteTaskAction: vi.fn(),
  undoTaskAction: vi.fn(),
  scheduleTaskAction: vi.fn(),
  addFromBarAction: vi.fn(),
  previewAddAction: vi.fn(),
}));
vi.mock("@/app/(app)/ask-action", () => ({
  applyBatchAction: vi.fn(),
  undoBatchAction: vi.fn(),
  askAction: vi.fn(),
  askChipsAction: vi.fn(),
}));
vi.mock("@/app/(app)/basics-action", () => ({
  skipMealAction: vi.fn(),
  eatMealAction: vi.fn(),
  moveMealAction: vi.fn(),
  resetMealAction: vi.fn(),
  undoMealAction: vi.fn(),
  moveSleepAction: vi.fn(),
  resetSleepAction: vi.fn(),
  undoSleepAction: vi.fn(),
}));

import AppLayout from "@/app/(app)/layout";
import { AddBar } from "@/components/layout/add-bar";

/** The first element of `type` in a server component's returned tree. */
function find(node: ReactNode, type: unknown): ReactElement | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = find(child, type);
      if (hit) return hit;
    }
    return null;
  }
  if (!isValidElement(node)) return null;
  if (node.type === type) return node;
  return find((node.props as { children?: ReactNode }).children, type);
}

describe("AppLayout", () => {
  it("gives the add bar the profile's zone, time format and life areas on any page", async () => {
    const tree = await AppLayout({ children: <p>Settings</p> });
    expect(find(tree, AddBar)?.props).toEqual({
      zone: "America/New_York",
      areas: AREAS,
      timeFormat: "24h",
    });
  });

  it("pads <main> on the right while the Ask sheet is open, on a laptop only", async () => {
    const tree = await AppLayout({ children: <p>Settings</p> });
    const main = find(tree, "main");
    expect(main?.props).toMatchObject({
      className: expect.stringContaining("group-data-[ask=open]/ask:min-[761px]:pr-[440px]"),
    });
  });
});
