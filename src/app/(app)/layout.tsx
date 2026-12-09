import { Suspense, type ReactNode } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { EditorProvider } from "@/components/editor/editor-provider";
import { AddBar } from "@/components/layout/add-bar";
import { FirstRun } from "@/components/layout/first-run";
import { SyncOnOpen } from "@/components/layout/sync-on-open";
import { TopBar } from "@/components/layout/top-bar";
import { DomainError, InstantSchema } from "@/modules/shared/domain";
import { isSignedIn, loadInboxCount, loadProfile, loadProfileOrSignIn } from "./data";
import {
  createEventAction,
  deleteEventAction,
  undoEventAction,
  updateEventAction,
} from "./event-action";
import {
  addTaskAction,
  deleteTaskAction,
  scheduleTaskAction,
  setTaskDoneAction,
  undoTaskAction,
  updateTaskAction,
} from "./task-action";

const editorActions = {
  create: createEventAction,
  update: updateEventAction,
  delete: deleteEventAction,
  undo: undoEventAction,
  addTask: addTaskAction,
  updateTask: updateTaskAction,
  setTaskDone: setTaskDoneAction,
  deleteTask: deleteTaskAction,
  undoTask: undoTaskAction,
  schedule: scheduleTaskAction,
};

// Signed-in pages read cookies and the database per request; they are never prerendered.
export const instant = false;

async function Chrome() {
  let profile;
  try {
    profile = await loadProfile();
  } catch (e) {
    // Account deleted on another device: this session's JWT is valid until it expires.
    if (!(e instanceof DomainError && e.code === "not_found")) throw e;
  }
  if (!profile) redirect("/sign-in"); // outside the try: redirect() throws
  const inboxCount = await loadInboxCount(InstantSchema.parse(new Date().toISOString()));
  return (
    <>
      <TopBar displayName={profile.displayName} inboxCount={inboxCount} />
      <FirstRun status={profile.onboardingStatus} />
    </>
  );
}

export default async function AppLayout({ children }: { children: ReactNode }) {
  await connection(); // auth reads the clock
  if (!(await isSignedIn())) redirect("/sign-in");
  const { weekStartsOn } = (await loadProfileOrSignIn()).preferences;
  return (
    <div className="mx-auto flex min-h-dvh max-w-[1600px] flex-col lg:h-dvh">
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to content
      </a>
      <Suspense fallback={<TopBar displayName="" />}>
        <Chrome />
      </Suspense>
      <EditorProvider actions={editorActions} weekStartsOn={weekStartsOn}>
        <main
          id="main"
          tabIndex={-1}
          className="flex-1 px-7 pt-1 outline-none max-[760px]:px-4 max-[760px]:pb-[150px] lg:min-h-0 lg:overflow-y-auto"
        >
          {children}
        </main>
        <AddBar />
        <SyncOnOpen />
      </EditorProvider>
    </div>
  );
}
