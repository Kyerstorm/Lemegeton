import { Writable } from "node:stream";
import pino from "pino";

type Level = "debug" | "info" | "warn" | "error";
type Context = Record<string, unknown>;
type LogEntry = { timestamp: string; level: Level; message: string; context?: Context };

const recent: LogEntry[] = [];

const output = new Writable({
  write(chunk, _encoding, callback) {
    try {
      const value = JSON.parse(chunk.toString("utf8")) as {
        time?: string | number;
        level?: Level;
        message?: string;
        context?: Context;
      };
      const entry: LogEntry = {
        timestamp: typeof value.time === "string"
          ? value.time
          : new Date(Number(value.time)).toISOString(),
        level: value.level ?? "info",
        message: value.message ?? "",
        ...(value.context && Object.keys(value.context).length ? { context: value.context } : {}),
      };
      recent.push(entry);
      if (recent.length > 500) recent.splice(0, recent.length - 500);

      const line = JSON.stringify(entry);
      if (entry.level === "error") console.error(line);
      else if (entry.level === "warn") console.warn(line);
      else console.log(line);
      callback();
    } catch (error) {
      callback(error instanceof Error ? error : new Error("Could not process a structured log entry."));
    }
  },
});

const pinoLogger = pino({
  level: "info",
  base: undefined,
  messageKey: "message",
  timestamp: pino.stdTimeFunctions.isoTime,
  redact: {
    paths: [
      "context.password", "context.token", "context.secret", "context.authorization",
      "context.cookie", "context['set-cookie']", "context.access_token", "context.refresh_token",
      "context.client_secret", "context.csrf", "context.cap_secret",
    ],
    censor: "[REDACTED]",
  },
  formatters: {
    level: label => ({ level: label }),
  },
}, output);

export function configureLogger(level: Level): void {
  pinoLogger.level = level;
}

function write(level: Level, message: string, context?: Context): void {
  if (context && Object.keys(context).length) pinoLogger[level]({ context }, message);
  else pinoLogger[level](message);
}

export function readRecentLogs(limit = 100): LogEntry[] {
  const bounded = Math.max(1, Math.min(250, Number.isSafeInteger(limit) ? limit : 100));
  return recent.slice(-bounded).reverse();
}

export const logger = {
  debug: (message: string, context?: Context) => write("debug", message, context),
  info: (message: string, context?: Context) => write("info", message, context),
  warn: (message: string, context?: Context) => write("warn", message, context),
  error: (message: string, context?: Context) => write("error", message, context),
};
