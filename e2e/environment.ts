import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

export const ROOT = resolve(import.meta.dirname, "..");
const PORT = process.env.E2E_PORT ?? "8799";
export const BASE_URL = `http://localhost:${PORT}`;

// The config is loaded again in every test process, so the folder is chosen once and handed down.
process.env.E2E_DATA_DIR ??= join(tmpdir(), `fretsight-e2e-${Date.now()}`);
export const DATA_DIR = process.env.E2E_DATA_DIR;
mkdirSync(DATA_DIR, { recursive: true });

export const serverEnv = {
  PORT,
  PUBLIC_URL: BASE_URL,
  API_URL: `http://127.0.0.1:${PORT}`,
  DATA_DIR,
  AUTH_SECRET: "e2e-only-auth-secret-0123456789abcdef",
  WORKER_TOKEN: "e2e-only-worker-token-0123456789abcdef",
  SECRETS_KEY: "e2e-only-secrets-key-0123456789abcdef",
  OPENAI_API_KEY: "",
  PIPELINE: "fixture",
  FIXTURE_STAGE_SECONDS: "0.15",
  // Never contact YouTube from a test.
  YTDLP_ENABLED: "false",
};
