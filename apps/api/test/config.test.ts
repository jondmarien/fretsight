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
    ytdlpEnabled: false,
    lyricsEnabled: false,
    maxUploadBytes: 200 * 1024 * 1024,
    maxDurationMs: 15 * 60_000,
    mediaTtlHours: 168,
    maxAudioBytes: 1024 * 1024 * 1024,
    maxActiveJobsPerUser: 3,
    trustProxy: false,
    publicServer: false,
    webDist: null,
  });
});

test("empty variables count as missing", () => {
  const config = loadConfig({ ...SECRETS, PORT: "", YTDLP_ENABLED: "", WEB_DIST: "" });
  expect(config).toMatchObject({ port: 3000, ytdlpEnabled: false, webDist: null });
});

test("PUBLIC_URL is reduced to its origin", () => {
  const env = { ...SECRETS, PUBLIC_URL: "https://songs.example.com/fretsight/" };
  expect(loadConfig(env).publicOrigin).toBe("https://songs.example.com");
});

test.each(["true", "1", "yes", "on"])(
  "YouTube downloads and lyrics are off until %s switches them on",
  (value) => {
    const env = { ...SECRETS, YTDLP_ENABLED: value, LYRICS_ENABLED: value };
    expect(loadConfig(env)).toMatchObject({ ytdlpEnabled: true, lyricsEnabled: true });
  },
);

test("a public server does not start with what the public may not have", () => {
  const contact = { COPYRIGHT_EMAIL: "copyright@example.com", OPERATOR_NAME: "Ann" };
  const env = {
    ...SECRETS,
    ...contact,
    PUBLIC_SERVER: "true",
    PUBLIC_URL: "https://songs.example.com",
  };
  expect(loadConfig(env)).toMatchObject({
    publicServer: true,
    ytdlpEnabled: false,
    copyrightContact: { email: "copyright@example.com", name: "Ann", address: null },
  });
  // Nobody should put an address online by accident.
  expect(loadConfig({ ...env, PUBLIC_SERVER: "false" }).copyrightContact).toBeNull();
  expect(failure({ ...env, COPYRIGHT_EMAIL: "" })).toContain("COPYRIGHT_EMAIL: is required");
  expect(failure({ ...env, COPYRIGHT_EMAIL: "nobody" })).toContain("COPYRIGHT_EMAIL");
  const wrong = { YTDLP_ENABLED: "true", LYRICS_ENABLED: "true", PUBLIC_URL: "http://1.2.3.4" };
  for (const [name, value] of Object.entries(wrong)) {
    const message = failure({ ...env, [name]: value });
    for (const other of Object.keys(wrong)) expect(message.includes(other)).toBe(other === name);
  }
  // Without an address the links would say localhost.
  expect(failure({ ...env, PUBLIC_URL: "" })).toContain("PUBLIC_URL");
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

test("the server takes no OpenAI key of its own, and a leftover one does not end up in the settings", () => {
  const config = loadConfig({ ...SECRETS, OPENAI_API_KEY: "sk-left-over" });
  expect(JSON.stringify(config)).not.toContain("sk-left-over");
});
