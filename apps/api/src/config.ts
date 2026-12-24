import { resolve } from "node:path";
import { z } from "zod";

const MIB = 1024 * 1024;

/** Compose files pass unset variables as empty strings; treat those as missing. */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === "" ? undefined : value), schema);

const count = (fallback: number, max: number) =>
  optional(z.coerce.number().int().min(1).max(max).default(fallback));
const flag = (fallback: boolean) => optional(z.stringbool().default(fallback));
const secret = z.string().min(32, "must be at least 32 characters");

const EnvSchema = z.object({
  DATA_DIR: optional(z.string().default("data")),
  PUBLIC_URL: optional(z.url({ protocol: /^https?$/ }).optional()),
  AUTH_SECRET: secret,
  WORKER_TOKEN: secret,
  HOST: optional(z.string().default("0.0.0.0")),
  PORT: optional(z.coerce.number().int().min(1).max(65_535).default(3000)),
  WEB_DIST: optional(z.string().optional()),
  TRUST_PROXY: flag(false),
  YTDLP_ENABLED: flag(true),
  MAX_UPLOAD_MB: count(200, 4096),
  MAX_DURATION_MIN: count(15, 180),
  MEDIA_TTL_HOURS: count(168, 24 * 365),
  MAX_ACTIVE_JOBS_PER_USER: count(3, 100),
});

export interface Config {
  dataDir: string;
  /** Scheme, host and port only. The one origin allowed to make cookie-authenticated writes. */
  publicOrigin: string;
  authSecret: string;
  workerToken: string;
  host: string;
  port: number;
  webDist: string | null;
  /** Take the client address from the last `X-Forwarded-For` entry. Only behind a reverse proxy. */
  trustProxy: boolean;
  ytdlpEnabled: boolean;
  maxUploadBytes: number;
  maxDurationMs: number;
  mediaTtlHours: number;
  maxActiveJobsPerUser: number;
}

type Env = Record<string, string | undefined>;

export class ConfigError extends Error {
  override name = "ConfigError";
}

/** Names the bad settings but never repeats their values, because two of them are secrets. */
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
  return {
    dataDir: resolve(values.DATA_DIR),
    publicOrigin: new URL(values.PUBLIC_URL ?? `http://localhost:${values.PORT}`).origin,
    authSecret: values.AUTH_SECRET,
    workerToken: values.WORKER_TOKEN,
    host: values.HOST,
    port: values.PORT,
    webDist: values.WEB_DIST ? resolve(values.WEB_DIST) : null,
    trustProxy: values.TRUST_PROXY,
    ytdlpEnabled: values.YTDLP_ENABLED,
    maxUploadBytes: values.MAX_UPLOAD_MB * MIB,
    maxDurationMs: values.MAX_DURATION_MIN * 60_000,
    mediaTtlHours: values.MEDIA_TTL_HOURS,
    maxActiveJobsPerUser: values.MAX_ACTIVE_JOBS_PER_USER,
  };
}

/** For the command line, which needs the database but none of the secrets. */
export function loadDataDir(env: Env): string {
  return resolve(parse(EnvSchema.pick({ DATA_DIR: true }), env).DATA_DIR);
}
