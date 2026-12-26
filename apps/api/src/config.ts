import { join, resolve } from "node:path";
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

/** Sent as a header. A stray space or line break would fail there, in an error that quotes the key. */
const apiKey = z
  .string()
  .trim()
  .regex(/^[\x21-\x7e]+$/, "must be one line without spaces");

const EnvSchema = z.object({
  DATA_DIR: optional(z.string().default(DEFAULT_DATA_DIR)),
  PUBLIC_URL: optional(z.url({ protocol: /^https?$/ }).optional()),
  AUTH_SECRET: secret,
  WORKER_TOKEN: secret,
  SECRETS_KEY: secret,
  OPENAI_API_KEY: optional(apiKey.optional()),
  ASTRA_MONTHLY_BUDGET_USD: optional(z.coerce.number().min(0).max(10_000).default(5)),
  ASTRA_SEND_AUDIO: flag(true),
  HOST: optional(z.string().default("127.0.0.1")),
  PORT: optional(z.coerce.number().int().min(1).max(65_535).default(3000)),
  WEB_DIST: optional(z.string().optional()),
  TRUST_PROXY: flag(false),
  YTDLP_ENABLED: flag(true),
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
  /** Pays for the admin and for the users the admin allows. */
  openaiApiKey: string | null;
  /** For the server's key, across everyone, per calendar month. */
  astraMonthlyBudgetUsd: number;
  /** Lets the song check hear the recording. Off = it only gets notes and chords. */
  astraSendAudio: boolean;
  host: string;
  port: number;
  webDist: string | null;
  /** Take the client address from the last `X-Forwarded-For` entry. Only behind a reverse proxy. */
  trustProxy: boolean;
  ytdlpEnabled: boolean;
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
  return {
    dataDir: resolve(values.DATA_DIR),
    publicOrigin: new URL(values.PUBLIC_URL ?? `http://localhost:${values.PORT}`).origin,
    authSecret: values.AUTH_SECRET,
    workerToken: values.WORKER_TOKEN,
    secretsKey: values.SECRETS_KEY,
    openaiApiKey: values.OPENAI_API_KEY ?? null,
    astraMonthlyBudgetUsd: values.ASTRA_MONTHLY_BUDGET_USD,
    astraSendAudio: values.ASTRA_SEND_AUDIO,
    host: values.HOST,
    port: values.PORT,
    webDist: values.WEB_DIST ? resolve(values.WEB_DIST) : null,
    trustProxy: values.TRUST_PROXY,
    ytdlpEnabled: values.YTDLP_ENABLED,
    maxUploadBytes: values.MAX_UPLOAD_MB * MIB,
    maxDurationMs: values.MAX_DURATION_MIN * 60_000,
    mediaTtlHours: values.MEDIA_TTL_HOURS,
    maxAudioBytes: values.MAX_AUDIO_MB_PER_USER * MIB,
    maxActiveJobsPerUser: values.MAX_ACTIVE_JOBS_PER_USER,
  };
}

/** For scripts that need the server's OpenAI key and nothing else. */
export function apiKeyFrom(env: Env): string | null {
  return parse(EnvSchema.pick({ OPENAI_API_KEY: true }), env).OPENAI_API_KEY ?? null;
}

/** For the command line, which needs the database but none of the secrets. */
export function loadDataDir(env: Env): string {
  return resolve(parse(EnvSchema.pick({ DATA_DIR: true }), env).DATA_DIR);
}
