import type { UserId } from "@/modules/shared/domain";

/** Removes the identity and, through cascades, every record the user owns. */
export interface AccountDeleter {
  deleteUser(userId: UserId): Promise<void>;
}
