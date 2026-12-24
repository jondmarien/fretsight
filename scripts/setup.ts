/**
 * One-time setup: `bun scripts/setup.ts [--fixture | --cpu | --cuda]`.
 * Without a flag it uses CUDA when an NVIDIA driver is present, otherwise CPU (Metal on Apple Silicon).
 */
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { ENV_FILE, has, ROOT, run, say, withSetting, WORKER_DIR } from "./lib.ts";

const FFMPEG_HINT: Partial<Record<NodeJS.Platform, string>> = {
  win32: "winget install --id Gyan.FFmpeg -e",
  darwin: "brew install ffmpeg",
  linux: "sudo apt install ffmpeg",
};
const UV_HINT: Partial<Record<NodeJS.Platform, string>> = {
  win32: "winget install --id astral-sh.uv -e",
  darwin: "brew install uv",
};

const flags = new Set(process.argv.slice(2));
const unknown = [...flags].filter((flag) => !["--fixture", "--cpu", "--cuda"].includes(flag));
if (unknown.length > 0 || flags.size > 1) {
  say("Usage: bun scripts/setup.ts [--fixture | --cpu | --cuda]");
  process.exit(2);
}

const missing: string[] = [];
if (Bun.version !== "1.5.0") say(`Note: tested with Bun 1.5.0, you have ${Bun.version}.`);
if (!has("uv"))
  missing.push(
    `uv: ${UV_HINT[process.platform] ?? "see https://docs.astral.sh/uv/getting-started/installation/"}`,
  );
if (!has("ffmpeg") || !has("ffprobe"))
  missing.push(
    `ffmpeg: ${FFMPEG_HINT[process.platform] ?? "see https://ffmpeg.org/download.html"}`,
  );
if (missing.length > 0) {
  say(
    `Install these first, then open a new terminal and run this again:\n  ${missing.join("\n  ")}`,
  );
  process.exit(1);
}

const fixture = flags.has("--fixture");
const device = flags.has("--cuda") || (!flags.has("--cpu") && has("nvidia-smi")) ? "cuda" : "cpu";

const pipeline = fixture ? "fixture" : "real";

if (existsSync(ENV_FILE)) {
  const before = await Bun.file(ENV_FILE).text();
  const after = withSetting(before, "PIPELINE", pipeline);
  if (after !== before) await writeFile(ENV_FILE, after);
  say(`Keeping the existing .env${after === before ? "" : `, now with PIPELINE=${pipeline}`}.`);
} else {
  const secret = (): string => randomBytes(32).toString("base64url");
  const template = await Bun.file(`${ROOT}/.env.example`).text();
  await writeFile(
    ENV_FILE,
    template
      .replace("AUTH_SECRET=", `AUTH_SECRET=${secret()}`)
      .replace("WORKER_TOKEN=", `WORKER_TOKEN=${secret()}`)
      .replace("SECRETS_KEY=", `SECRETS_KEY=${secret()}`)
      .replace("PIPELINE=real", `PIPELINE=${pipeline}`),
    // Only you may read it. Windows ignores this and uses the rights of your user folder.
    { mode: 0o600 },
  );
  say("Wrote .env with new secrets.");
}

await run(["bun", "install", "--frozen-lockfile"]);
await run(["bun", "run", "build"]);
await run(
  ["uv", "sync", "--frozen", ...(fixture ? [] : ["--extra", device, "--extra", "youtube"])],
  WORKER_DIR,
);

say(`
Ready (${fixture ? "fixture pipeline, no ML" : device}).
  Start everything:     bun scripts/start.ts
  Create an invite:     bun scripts/invite.ts
The first song also downloads the models, a few hundred MB, once.`);
