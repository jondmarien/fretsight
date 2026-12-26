import { expect, test } from "bun:test";
import { join, resolve } from "node:path";
import { ConfigError, loadConfig, loadDataDir } from "../src/config.ts";

const SECRETS = {
  AUTH_SECRET: "a".repeat(32),
  WORKER_TOKEN: "b".repeat(32),
  SECRETS_KEY: "c".repeat(32),
};

const failure = (env: Record<string, string>): string => {
  try {
    loadConfig(env);
  } catch (error) {
    if (error instanceof ConfigError) return error.message;
  }
  throw new Error("Expected a ConfigError");
};

test("the three secrets are enough to start, with the documented defaults", () => {
  expect(loadConfig(SECRETS)).toMatchObject({
    publicOrigin: "http://localhost:3000",
    ytdlpEnabled: true,
    maxUploadBytes: 200 * 1024 * 1024,
    maxDurationMs: 15 * 60_000,
    mediaTtlHours: 168,
    maxAudioBytes: 1024 * 1024 * 1024,
    maxActiveJobsPerUser: 3,
    trustProxy: false,
    webDist: null,
  });
});

test("empty variables count as missing", () => {
  const config = loadConfig({ ...SECRETS, PORT: "", YTDLP_ENABLED: "", WEB_DIST: "" });
  expect(config).toMatchObject({ port: 3000, ytdlpEnabled: true, webDist: null });
});

test("PUBLIC_URL is reduced to its origin", () => {
  const env = { ...SECRETS, PUBLIC_URL: "https://songs.example.com/fretsight/" };
  expect(loadConfig(env).publicOrigin).toBe("https://songs.example.com");
});

test.each(["false", "0", "no", "off"])("YTDLP_ENABLED=%s turns yt-dlp off", (value) => {
  expect(loadConfig({ ...SECRETS, YTDLP_ENABLED: value }).ytdlpEnabled).toBe(false);
});

test("the recording goes to Astra unless that is turned off", () => {
  expect(loadConfig(SECRETS).astraSendAudio).toBe(true);
  expect(loadConfig({ ...SECRETS, ASTRA_SEND_AUDIO: "" }).astraSendAudio).toBe(true);
  expect(loadConfig({ ...SECRETS, ASTRA_SEND_AUDIO: "false" }).astraSendAudio).toBe(false);
});

test("bad settings are named without repeating their values", () => {
  const message = failure({ AUTH_SECRET: "hunter2-short", PORT: "seventy", PUBLIC_URL: "ftp://x" });
  for (const name of ["AUTH_SECRET", "WORKER_TOKEN", "PORT", "PUBLIC_URL"])
    expect(message).toContain(name);
  expect(message).not.toContain("hunter2");
});

test("the auth secret and the worker token must differ", () => {
  expect(failure({ ...SECRETS, WORKER_TOKEN: SECRETS.AUTH_SECRET })).toContain("WORKER_TOKEN");
});

test("the data folder can be read without the secrets", () => {
  expect(loadDataDir({ DATA_DIR: "somewhere" })).toEndWith("somewhere");
});

test("without DATA_DIR every program uses the same folder, wherever it is started", () => {
  const shared = resolve(import.meta.dir, "..", "..", "..", "data");
  const before = process.cwd();
  try {
    for (const folder of [before, import.meta.dir, join(import.meta.dir, "..")]) {
      process.chdir(folder);
      expect(loadDataDir({})).toBe(shared);
      expect(loadConfig(SECRETS).dataDir).toBe(shared);
    }
  } finally {
    process.chdir(before);
  }
});

test("the key for saved API keys is a secret of its own", () => {
  expect(failure({ ...SECRETS, SECRETS_KEY: "" })).toContain("SECRETS_KEY: is required");
  expect(failure({ ...SECRETS, SECRETS_KEY: "too-short" })).toContain("SECRETS_KEY");
  for (const other of [SECRETS.AUTH_SECRET, SECRETS.WORKER_TOKEN])
    expect(failure({ ...SECRETS, SECRETS_KEY: other })).toContain("SECRETS_KEY: must differ");
});

test("Astra's settings are optional, and a broken key is refused without being repeated", () => {
  expect(loadConfig({ ...SECRETS, OPENAI_API_KEY: "" })).toMatchObject({
    openaiApiKey: null,
    astraMonthlyBudgetUsd: 5,
  });
  const env = { ...SECRETS, OPENAI_API_KEY: " sk-abc\n", ASTRA_MONTHLY_BUDGET_USD: "0.5" };
  expect(loadConfig(env)).toMatchObject({ openaiApiKey: "sk-abc", astraMonthlyBudgetUsd: 0.5 });
  const message = failure({
    ...SECRETS,
    OPENAI_API_KEY: "sk-abc def",
    ASTRA_MONTHLY_BUDGET_USD: "-1",
  });
  expect(message).toContain("OPENAI_API_KEY");
  expect(message).toContain("ASTRA_MONTHLY_BUDGET_USD");
  expect(message).not.toContain("sk-abc");
});
