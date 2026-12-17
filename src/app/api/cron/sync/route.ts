import { timingSafeEqual } from "node:crypto";
import { connection } from "next/server";
import { integrationDepsFor } from "@/app/(app)/data";
import { serverEnv } from "@/infrastructure/config/server-env";
import { logger } from "@/infrastructure/logging/server-logger";
import { createAdminSupabase } from "@/infrastructure/supabase/admin";
import { backfillGuesses } from "@/modules/area-guess/application/use-cases";
import { syncConnection } from "@/modules/integrations/application/sync";
import {
  CalendarConnectionIdSchema,
  DomainError,
  InstantSchema,
  UserIdSchema,
} from "@/modules/shared/domain";
import { IntegrationError } from "@/modules/integrations/application/ports";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * The daily sync job (scheduled in Stage 7). Admin-client importers: this route,
 * account-deleter.ts and connection-secrets-repository.ts.
 */
export async function GET(request: Request): Promise<Response> {
  await connection(); // per request, never prerendered (Cache Components forbids `dynamic`)
  if (!authorized(request.headers.get("authorization"), serverEnv().CRON_SECRET)) {
    return Response.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }

  const db = createAdminSupabase();
  const deps = integrationDepsFor(db);
  // The one cross-owner read: ids only. Every later query is scoped to the row's owner.
  const { data, error } = await db
    .from("connections")
    .select("owner_id, id")
    .in("status", ["active", "error"]);
  if (error) throw new DomainError("storage_failed", `connections read failed: ${error.code}`);

  let synced = 0;
  let failed = 0;
  // Sequential: keeps provider rate limits and database load flat.
  for (const row of data) {
    try {
      const now = InstantSchema.parse(new Date().toISOString());
      const { failure } = await syncConnection(
        UserIdSchema.parse(row.owner_id),
        CalendarConnectionIdSchema.parse(row.id),
        deps,
        now,
      );
      if (failure === null) synced++;
      else {
        failed++;
        logger().error("integrations.cron_sync_failed", { connectionId: row.id, code: failure });
      }
    } catch (e) {
      failed++;
      const code =
        e instanceof DomainError || e instanceof IntegrationError ? e.code : "sync_failed";
      logger().error("integrations.cron_sync_failed", { connectionId: row.id, code });
    }
  }
  // Then each owner's events with no area guess yet (Orbit's own, or a guess that failed).
  for (const ownerId of new Set(data.map((row) => row.owner_id))) {
    try {
      await backfillGuesses(UserIdSchema.parse(ownerId), deps);
    } catch (e) {
      const code = e instanceof DomainError ? e.code : "unexpected";
      logger().error("area_guess.cron_backfill_failed", { userId: ownerId, code });
    }
  }
  return Response.json({ synced, failed }, { headers: NO_STORE });
}

/** Constant-time compare; a server without a secret accepts nothing. */
function authorized(header: string | null, secret: string | undefined): boolean {
  if (!secret || header === null) return false;
  const given = Buffer.from(header);
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
