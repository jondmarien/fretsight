import { join, resolve } from "node:path";
import type { ServerConfig } from "@fretsight/schema";
import { z } from "zod";

const MIB = 1024 * 1024;
/** Next to `apps`, whatever folder a program is started from: they must all find the same database. */
const DEFAULT_DATA_DIR = join(import.meta.dir, "..", "..", "..", "data");

/** Compose files pass unset variables as empty strings; treat those as missing. */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === "" ? undefined : value), schema);

const count = (fallback: number, max: number) =>
  optional(z.coerce.number().int().min(1).max(max).default(fallback));
const flag = (fallback: boolean) => optional(z.stringbool().default(fallback));
const secret = z.string().min(32, "must be at least 32 characters");

const EnvSchema = z.object({
  DATA_DIR: optional(z.string().default(DEFAULT_DATA_DIR)),
  PUBLIC_URL: optional(z.url({ protocol: /^https?$/ }).optional()),
  AUTH_SECRET: secret,
  WORKER_TOKEN: secret,
  SECRETS_KEY: secret,
  HOST: optional(z.string().default("127.0.0.1")),
  PORT: optional(z.coerce.number().int().min(1).max(65_535).default(3000)),
  WEB_DIST: optional(z.string().optional()),
  TRUST_PROXY: flag(false),
  PUBLIC_SERVER: flag(false),
  COPYRIGHT_EMAIL: optional(z.email().optional()),
  OPERATOR_NAME: optional(z.string().max(200).optional()),
  OPERATOR_ADDRESS: optional(z.string().max(500).optional()),
  YTDLP_ENABLED: flag(false),
  LYRICS_ENABLED: flag(false),
  MAX_UPLOAD_MB: count(200, 4096),
  MAX_DURATION_MIN: count(15, 180),
  MEDIA_TTL_HOURS: count(168, 24 * 365),
  MAX_AUDIO_MB_PER_USER: count(1024, 1024 * 1024),
  MAX_ACTIVE_JOBS_PER_USER: count(3, 100),
});

export interface Config {
  dataDir: string;
  /** Scheme, host and port only. The one origin allowed to make cookie-authenticated writes. */
  publicOrigin: string;
  authSecret: string;
  workerToken: string;
  /** Encrypts the API keys people save. Changing it makes every saved key unreadable. */
  secretsKey: string;
  host: string;
  port: number;
  webDist: string | null;
  /** Take the client address from the last `X-Forwarded-For` entry. Only behind a reverse proxy. */
  trustProxy: boolean;
  /**
   * Strangers can have an account here, so what the law asks of such a server applies: the promise at
   * every upload, no YouTube downloads and no lyrics without a licence.
   */
  publicServer: boolean;
  /** Where musicians and publishers can complain. Null on somebody's own server. */
  copyrightContact: ServerConfig["copyrightContact"];
  /** Off unless switched on: YouTube's terms do not allow downloads. */
  ytdlpEnabled: boolean;
  /** Off unless switched on: the collection they come from gives no licence for them. */
  lyricsEnabled: boolean;
  maxUploadBytes: number;
  maxDurationMs: number;
  mediaTtlHours: number;
  /** Nobody but the admin may add audio once theirs takes this much. */
  maxAudioBytes: number;
  maxActiveJobsPerUser: number;
}

type Env = Record<string, string | undefined>;

export class ConfigError extends Error {
  override name = "ConfigError";
}

/** Names the bad settings but never repeats their values, because some of them are secrets. */
function parse<T extends z.ZodType>(schema: T, env: Env): z.output<T> {
  const result = schema.safeParse(env);
  if (result.success) return result.data;
  const problems = result.error.issues.map((issue) => {
    const name = issue.path.join(".");
    return `  ${name}: ${env[name] ? issue.message : "is required"}`;
  });
  throw new ConfigError(`Invalid settings:\n${problems.join("\n")}`);
}

export function loadConfig(env: Env): Config {
  const values = parse(EnvSchema, env);
  if (values.AUTH_SECRET === values.WORKER_TOKEN)
    throw new ConfigError("Invalid settings:\n  WORKER_TOKEN: must differ from AUTH_SECRET");
  if ([values.AUTH_SECRET, values.WORKER_TOKEN].includes(values.SECRETS_KEY))
    throw new ConfigError(
      "Invalid settings:\n  SECRETS_KEY: must differ from AUTH_SECRET and WORKER_TOKEN",
    );
  if (values.PUBLIC_SERVER) assertFitForThePublic(values);
  return {
    dataDir: resolve(values.DATA_DIR),
    publicOrigin: new URL(values.PUBLIC_URL ?? `http://localhost:${values.PORT}`).origin,
    authSecret: values.AUTH_SECRET,
    workerToken: values.WORKER_TOKEN,
    secretsKey: values.SECRETS_KEY,
    host: values.HOST,
    port: values.PORT,
    webDist: values.WEB_DIST ? resolve(values.WEB_DIST) : null,
    trustProxy: values.TRUST_PROXY,
    publicServer: values.PUBLIC_SERVER,
    copyrightContact:
      values.PUBLIC_SERVER && values.COPYRIGHT_EMAIL
        ? {
            email: values.COPYRIGHT_EMAIL,
            name: values.OPERATOR_NAME ?? null,
            address: values.OPERATOR_ADDRESS ?? null,
          }
        : null,
    ytdlpEnabled: values.YTDLP_ENABLED,
    lyricsEnabled: values.LYRICS_ENABLED,
    maxUploadBytes: values.MAX_UPLOAD_MB * MIB,
    maxDurationMs: values.MAX_DURATION_MIN * 60_000,
    mediaTtlHours: values.MEDIA_TTL_HOURS,
    maxAudioBytes: values.MAX_AUDIO_MB_PER_USER * MIB,
    maxActiveJobsPerUser: values.MAX_ACTIVE_JOBS_PER_USER,
  };
}

/** Refuses to start, because a warning in a log is read by nobody. */
function assertFitForThePublic(values: z.output<typeof EnvSchema>): void {
  const problems = [
    values.YTDLP_ENABLED && "YTDLP_ENABLED: must be off, because YouTube does not allow downloads",
    values.LYRICS_ENABLED &&
      "LYRICS_ENABLED: must be off, because the words come without a licence",
    !values.COPYRIGHT_EMAIL && "COPYRIGHT_EMAIL: is required, so that musicians can complain",
    !values.PUBLIC_URL?.startsWith("https://") && "PUBLIC_URL: must be an https address",
  ].filter((problem) => problem !== false);
  if (problems.length > 0)
    throw new ConfigError(`Not with PUBLIC_SERVER=true:\n  ${problems.join("\n  ")}`);
}

/** For the command line, which needs the database but none of the secrets. */
export function loadDataDir(env: Env): string {
  return resolve(parse(EnvSchema.pick({ DATA_DIR: true }), env).DATA_DIR);
}
