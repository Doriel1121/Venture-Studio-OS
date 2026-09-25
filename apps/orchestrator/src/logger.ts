import { pino, type Logger } from "pino";

export type { Logger };

export function createLogger(level: string): Logger {
  return pino({
    level,
    base: { service: "orchestrator" },
    redact: { paths: ["*.apiKey", "*.authorization", "headers.x-api-key"], remove: true },
  });
}
