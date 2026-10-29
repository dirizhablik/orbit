import "server-only";
import { AppEnvironmentSchema, LogLevelSchema } from "@/infrastructure/config/env-schema";
import { createLogger, type Logger } from "./logger";

let instance: Logger | undefined;

/**
 * Process-wide logger. Reads its two settings defensively instead of through
 * `serverEnv()`, so it still works when the rest of the environment is invalid
 * and that failure itself needs to be logged.
 */
export function logger(): Logger {
  instance ??= createLogger({
    level: LogLevelSchema.catch("info").parse(process.env.LOG_LEVEL),
    base: {
      service: "orbit-web",
      env: AppEnvironmentSchema.catch("development").parse(process.env.APP_ENV),
    },
  });
  return instance;
}
