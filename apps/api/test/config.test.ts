import { expect, test } from "bun:test";
import { ConfigError, loadConfig, loadDataDir } from "../src/config.ts";

const SECRETS = { AUTH_SECRET: "a".repeat(32), WORKER_TOKEN: "b".repeat(32) };

const failure = (env: Record<string, string>): string => {
  try {
    loadConfig(env);
  } catch (error) {
    if (error instanceof ConfigError) return error.message;
  }
  throw new Error("Expected a ConfigError");
};

test("the two secrets are enough to start, with the documented defaults", () => {
  expect(loadConfig(SECRETS)).toMatchObject({
    publicOrigin: "http://localhost:3000",
    ytdlpEnabled: true,
    maxUploadBytes: 200 * 1024 * 1024,
    maxDurationMs: 15 * 60_000,
    mediaTtlHours: 168,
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

test("bad settings are named without repeating their values", () => {
  const message = failure({ AUTH_SECRET: "hunter2-short", PORT: "seventy", PUBLIC_URL: "ftp://x" });
  for (const name of ["AUTH_SECRET", "WORKER_TOKEN", "PORT", "PUBLIC_URL"])
    expect(message).toContain(name);
  expect(message).not.toContain("hunter2");
});

test("the two secrets must differ", () => {
  expect(failure({ AUTH_SECRET: "a".repeat(32), WORKER_TOKEN: "a".repeat(32) })).toContain(
    "WORKER_TOKEN",
  );
});

test("the data folder can be read without the secrets", () => {
  expect(loadDataDir({ DATA_DIR: "somewhere" })).toEndWith("somewhere");
});
