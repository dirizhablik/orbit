import { connection } from "next/server";
import { deps } from "@/app/(app)/data";
import { getActor } from "@/infrastructure/auth/get-actor";
import { exportAccountData } from "@/modules/profile/application/account-use-cases";
import { InstantSchema } from "@/modules/shared/domain";

export async function GET(): Promise<Response> {
  await connection();
  const headers = { "Cache-Control": "no-store" };
  const actor = await getActor();
  if (!actor) return Response.json({ error: "unauthenticated" }, { status: 401, headers });

  const now = new Date();
  const data = await exportAccountData(actor, await deps(), InstantSchema.parse(now.toISOString()));
  return new Response(JSON.stringify(data, null, 2), {
    headers: {
      ...headers,
      "Content-Type": "application/json",
      "Content-Disposition": `attachment; filename="orbit-export-${now.toISOString().slice(0, 10)}.json"`,
    },
  });
}
