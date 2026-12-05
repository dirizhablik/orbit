import { requireActor, type Actor } from "@/modules/shared/application";
import { DomainError, type CalendarConnectionId, type UserId } from "@/modules/shared/domain";
import { ProviderSchema } from "../domain";
import { IntegrationError, type IntegrationDeps } from "./ports";

export type RevokeDeps = Pick<IntegrationDeps, "connections" | "secrets" | "google">;
type Log = (code: string) => void;

/** Revokes at Google (best effort, logged by code), then deletes the connection and its data. */
export async function disconnect(
  actor: Actor | null,
  provider: unknown,
  deps: RevokeDeps,
  log: Log,
): Promise<void> {
  const { userId } = requireActor(actor);
  const parsed = ProviderSchema.safeParse(provider);
  if (!parsed.success) throw new DomainError("validation_failed", "Unknown provider");
  const connection = await deps.connections.get(userId, parsed.data);
  if (connection === null) return;
  if (connection.provider === "google") await revokeGoogle(userId, connection.id, deps, log);
  await deps.connections.delete(userId, connection.id);
}

/** For account deletion: revokes Google access; the account deleter removes the rows. */
export async function revokeAllConnections(
  ownerId: UserId,
  deps: RevokeDeps,
  log: Log,
): Promise<void> {
  const google = await deps.connections.get(ownerId, "google");
  if (google) await revokeGoogle(ownerId, google.id, deps, log);
}

async function revokeGoogle(
  ownerId: UserId,
  connectionId: CalendarConnectionId,
  deps: RevokeDeps,
  log: Log,
): Promise<void> {
  try {
    const refreshToken = await deps.secrets.get(ownerId, connectionId);
    if (refreshToken !== null) await deps.google.revoke(refreshToken);
  } catch (error) {
    log(error instanceof IntegrationError ? error.code : "google_revoke_failed");
  }
}
