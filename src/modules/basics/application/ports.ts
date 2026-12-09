import type { UserId } from "@/modules/shared/domain";
import type { Routine } from "../domain";

/** Later stage-5 tasks add `overrides`, `dismissals` and `log` here. */
export interface BasicsRepository {
  routine: {
    /** Null when the user has never saved one (callers fall back to defaults). */
    get(userId: UserId): Promise<Routine | null>;
    save(userId: UserId, routine: Routine): Promise<void>;
  };
}
