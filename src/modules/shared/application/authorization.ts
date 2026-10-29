import { DomainError, type UserId } from "@/modules/shared/domain";
import type { Actor } from "./actor";

/**
 * Object-level authorization: deny by default, allow only the owner.
 *
 * Callers should treat a non-owned record exactly like a missing one, so the
 * existence of other users' records is not disclosed (`not_found`, not
 * `forbidden`). Row-level security in Postgres enforces the same rule
 * independently; this check exists so application logic never depends on RLS
 * alone, e.g. in code paths that use elevated credentials.
 */
export function canAccess(actor: Actor | null, resource: { readonly ownerId: UserId }): boolean {
  return actor !== null && actor.kind === "user" && actor.userId === resource.ownerId;
}

export function requireOwned<T extends { readonly ownerId: UserId }>(
  actor: Actor | null,
  resource: T | null,
): T {
  if (resource === null || !canAccess(actor, resource)) {
    throw new DomainError("not_found", "Resource not found");
  }
  return resource;
}

export function requireActor(actor: Actor | null): Actor {
  if (actor === null) throw new DomainError("unauthenticated", "Authentication required");
  return actor;
}
