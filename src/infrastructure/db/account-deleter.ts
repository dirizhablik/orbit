import "server-only";
import { createAdminSupabase } from "@/infrastructure/supabase/admin";
import type { AccountDeleter } from "@/modules/profile/application/account-deleter";
import { DomainError, type UserId } from "@/modules/shared/domain";

// New user-owned tables must reference auth.users with on delete cascade, or deletion leaves data behind.
// Admin client importers: this file and connection-secrets-repository.ts.
export class SupabaseAccountDeleter implements AccountDeleter {
  async deleteUser(userId: UserId): Promise<void> {
    const { error } = await createAdminSupabase().auth.admin.deleteUser(userId);
    if (error)
      throw new DomainError(
        "storage_failed",
        `Account deletion failed: ${error.code ?? error.status}`,
      );
  }
}
