import type { LogLevel } from "@/infrastructure/config/env-schema";
import { redactRecord } from "./redact";

const LEVEL_ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export type LogFields = Record<string, unknown>;

export interface Logger {
  debug(event: string, fields?: LogFields): void;
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields): void;
  child(fields: LogFields): Logger;
}

type Sink = (line: string, level: LogLevel) => void;

const consoleSink: Sink = (line, level) => {
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
};

/**
 * JSON-lines logger. `event` is a stable, dot-separated name such as
 * `health.checked`; free-form user content never belongs in it. All fields
 * pass through `redact` before serialization.
 */
export function createLogger(options: {
  level: LogLevel;
  base?: LogFields;
  sink?: Sink;
  now?: () => Date;
}): Logger {
  const { level, base = {}, sink = consoleSink, now = () => new Date() } = options;

  const write = (entryLevel: LogLevel, event: string, fields: LogFields = {}) => {
    if (LEVEL_ORDER[entryLevel] < LEVEL_ORDER[level]) return;
    // Reserved keys come last so caller fields cannot overwrite them.
    const entry = {
      ...redactRecord({ ...base, ...fields }),
      time: now().toISOString(),
      level: entryLevel,
      event,
    };
    let line: string;
    try {
      line = JSON.stringify(entry);
    } catch {
      line = JSON.stringify({
        time: entry.time,
        level: entryLevel,
        event,
        logError: "unserializable_fields",
      });
    }
    sink(line, entryLevel);
  };

  return {
    debug: (event, fields) => write("debug", event, fields),
    info: (event, fields) => write("info", event, fields),
    warn: (event, fields) => write("warn", event, fields),
    error: (event, fields) => write("error", event, fields),
    child: (fields) => createLogger({ level, base: { ...base, ...fields }, sink, now }),
  };
}
