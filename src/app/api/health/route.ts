import { connection } from "next/server";
import { serverEnv } from "@/infrastructure/config/server-env";
import { logger } from "@/infrastructure/logging/server-logger";

/**
 * Liveness check for uptime monitors and post-deploy verification.
 * Reports no configuration values, only that the process is up and its
 * environment validates. Dependency (database) readiness arrives with M1.
 */
export async function GET(): Promise<Response> {
  await connection();
  const headers = { "Cache-Control": "no-store" };

  try {
    const env = serverEnv();
    return Response.json(
      {
        status: "ok",
        environment: env.APP_ENV,
        version: env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? "local",
      },
      { headers },
    );
  } catch (error) {
    logger().error("health.env_invalid", { error });
    return Response.json({ status: "error" }, { status: 503, headers });
  }
}
