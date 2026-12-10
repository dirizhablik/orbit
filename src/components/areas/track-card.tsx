"use client";

import { answerTrackAction } from "@/app/(app)/areas/actions";
import { Button } from "@/components/ui/button";
import type { TrackSuggestion } from "@/modules/insights/domain";
import type { LifeAreaId } from "@/modules/shared/domain";
import { useSave, useServerState } from "./shared";

/** "Track it?" for a title that keeps recurring in the area; either answer hides it. */
export function TrackCard({ areaId, track }: { areaId: LifeAreaId; track: TrackSuggestion }) {
  const [shown, setShown] = useServerState<TrackSuggestion | null>(track);
  const save = useSave();
  if (!shown) return null;

  function answer(accept: boolean) {
    setShown(null);
    const { key, title, perWeek } = track;
    void save(answerTrackAction({ key, accept, areaId, title, perWeek }), () => setShown(track));
  }

  return (
    <div className="mt-3.5 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border px-3 py-2.5 text-sm">
      <p className="min-w-0 flex-1">
        You&apos;ve done {track.title} {track.weeks} of the last 6 weeks. Track it?
      </p>
      <div className="flex gap-1.5">
        <Button size="sm" onClick={() => answer(true)}>
          Track it
        </Button>
        <Button size="sm" variant="ghost" onClick={() => answer(false)}>
          Not now
        </Button>
      </div>
    </div>
  );
}
