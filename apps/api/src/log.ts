type Level = "debug" | "info" | "warn" | "error";
type Fields = Record<string, string | number | boolean | null | undefined>;

export type Logger = Record<Level, (message: string, fields?: Fields) => void>;

/**
 * Session, share, invite and lease tokens and all hashes are unbroken runs of 32 or more characters.
 * Nothing we log on purpose looks like that, except our own ids, which are UUIDs and not secret.
 */
const LONG_TOKEN = /[A-Za-z0-9_\-+/=%.]{32,}/g;
/** API keys of any length, in case one ever ends up in an error. */
const API_KEY = /\bsk-[\w-]{8,}/g;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const EMAIL = /[^\s"'<>:,;=()[\]]+@[^\s"'<>:,;=()[\]]+/g;

export const redact = (text: string): string =>
  text
    .replace(API_KEY, "[redacted]")
    .replace(LONG_TOKEN, (match) => (UUID.test(match) ? match : "[redacted]"))
    .replace(EMAIL, "[email]");

/**
 * Drizzle puts the bound values of a failed query in its message. Those can be password hashes, so only
 * the database's own error is used.
 */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return "Unknown error";
  if (/^Failed (query|to run the query)/.test(error.message) || "params" in error)
    return error.cause instanceof Error ? describeError(error.cause) : "Database query failed";
  return `${error.name}: ${error.message}`;
}

const stackFrames = (error: unknown): string | undefined =>
  error instanceof Error
    ? error.stack
        ?.split("\n")
        .filter((line) => /^\s+at /.test(line))
        .slice(0, 8)
        .map((line) =>
          line
            .trim()
            .replaceAll("\\", "/")
            .replace(/\S*\/(?=[^/]+$)/, ""),
        )
        .join(" < ")
    : undefined;

export const errorFields = (error: unknown): Fields => ({
  error: describeError(error),
  at: stackFrames(error),
});

/** One JSON object per line. Every string value passes through `redact`. */
export function createLogger(write: (line: string) => void, showDebug = true): Logger {
  const at =
    (level: Level) =>
    (message: string, fields: Fields = {}): void => {
      if (level === "debug" && !showDebug) return;
      const safe = Object.fromEntries(
        Object.entries(fields).map(([key, value]) => [
          key,
          typeof value === "string" ? redact(value) : value,
        ]),
      );
      write(
        JSON.stringify({
          time: new Date().toISOString(),
          level,
          message: redact(message),
          ...safe,
        }),
      );
    };
  return { debug: at("debug"), info: at("info"), warn: at("warn"), error: at("error") };
}
