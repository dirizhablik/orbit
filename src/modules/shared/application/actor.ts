import type { UserId } from "@/modules/shared/domain";

/**
 * The authenticated principal on whose behalf a use case runs. Produced only
 * by the server-side session adapter after verifying the session; never
 * constructed from client-supplied identifiers.
 */
export interface Actor {
  readonly kind: "user";
  readonly userId: UserId;
}
