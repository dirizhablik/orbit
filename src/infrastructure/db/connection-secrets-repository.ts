import "server-only";
import type { createSecretBox } from "@/infrastructure/crypto/secret-box";
import { createAdminSupabase } from "@/infrastructure/supabase/admin";
import type { SecretStore } from "@/modules/integrations/application/ports";
import { DomainError, type CalendarConnectionId, type UserId } from "@/modules/shared/domain";
import { sealedFromRow, sealedToRow } from "./mappers";

/**
 * connection_secrets has no policies, so only the admin client reaches it. Every query names the
 * owner; on write, the (owner_id, connection_id) foreign key rejects another owner's connection.
 */
export class SupabaseSecretStore implements SecretStore {
  constructor(private readonly box: ReturnType<typeof createSecretBox>) {}

  async put(ownerId: UserId, connectionId: CalendarConnectionId, plaintext: string) {
    const { error } = await createAdminSupabase()
      .from("connection_secrets")
      .upsert(
        {
          connection_id: connectionId,
          owner_id: ownerId,
          ...sealedToRow(this.box.seal(plaintext)),
        },
        { onConflict: "connection_id" },
      );
    if (error) {
      throw new DomainError("storage_failed", `connection_secrets upsert failed: ${error.code}`);
    }
  }

  async get(ownerId: UserId, connectionId: CalendarConnectionId): Promise<string | null> {
    const { data, error } = await createAdminSupabase()
      .from("connection_secrets")
      .select("ciphertext, iv, auth_tag, key_version")
      .eq("connection_id", connectionId)
      .eq("owner_id", ownerId)
      .maybeSingle();
    if (error) {
      throw new DomainError("storage_failed", `connection_secrets read failed: ${error.code}`);
    }
    return data === null ? null : this.box.open(sealedFromRow(data));
  }
}
