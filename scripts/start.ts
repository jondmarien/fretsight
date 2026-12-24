/**
 * Runs the API and the worker together: `bun scripts/start.ts`. Add `--dev` for hot reload and the
 * Vite dev server. Ctrl+C stops everything.
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { ENV_FILE, ROOT, say, WORKER_DIR } from "./lib.ts";

if (!existsSync(ENV_FILE) && !process.env["WORKER_TOKEN"]) {
  say("No .env found. Run this first: bun scripts/setup.ts");
  process.exit(1);
}

const dev = process.argv.includes("--dev");
/** An empty value in .env means the same as none. */
const setting = (name: string, fallback: string): string => process.env[name] || fallback;
const port = setting("PORT", "8787");
const env = {
  ...process.env,
  PORT: port,
  DATA_DIR: resolve(ROOT, setting("DATA_DIR", "data")),
  WEB_DIST: resolve(ROOT, "apps/web/dist"),
  // Only this computer can connect, unless .env says otherwise.
  HOST: setting("HOST", "127.0.0.1"),
  API_URL: setting("API_URL", `http://127.0.0.1:${port}`),
  // The API only accepts changes from the page it expects, and in development Vite serves that page.
  ...(dev ? { PUBLIC_URL: "http://localhost:5173" } : {}),
  PYTHONUTF8: "1",
  PYTHONUNBUFFERED: "1",
};

const COLORS = { api: 36, worker: 33, web: 35 } as const;
type Name = keyof typeof COLORS;

async function relay(name: Name, stream: ReadableStream<Uint8Array>): Promise<void> {
  const tag = process.stdout.isTTY
    ? `\x1b[${COLORS[name]}m${name.padEnd(6)}\x1b[0m`
    : name.padEnd(6);
  let rest = "";
  const print = (line: string): void => void process.stdout.write(`${tag} ${line}\n`);
  const decoder = new TextDecoder();
  for await (const chunk of stream) {
    const lines = (rest + decoder.decode(chunk, { stream: true })).split(/\r?\n/);
    rest = lines.pop() ?? "";
    lines.forEach(print);
  }
  if (rest) print(rest);
}

function start(name: Name, command: string[], cwd: string): Bun.Subprocess {
  // The worker handles untrusted media, so it does not get these. It could still read .env as the
  // same user: Docker separates them properly, and is the better choice for strangers' files.
  const { AUTH_SECRET, SECRETS_KEY, OPENAI_API_KEY, ...shared } = env as Record<
    string,
    string | undefined
  >;
  const childEnv = name === "api" ? env : shared;
  const child = Bun.spawn(command, { cwd, env: childEnv, stdio: ["ignore", "pipe", "pipe"] });
  void relay(name, child.stdout);
  void relay(name, child.stderr);
  return child;
}

const children = [
  start("api", ["bun", ...(dev ? ["--hot"] : []), "src/main.ts"], resolve(ROOT, "apps/api")),
  start("worker", ["uv", "run", "--no-sync", "fretsight-worker"], WORKER_DIR),
  ...(dev ? [start("web", ["bun", "--bun", "vite"], resolve(ROOT, "apps/web"))] : []),
];

let stopping: Promise<never> | undefined;
/** The first caller decides the exit code. Later ones wait for the same shutdown. */
function stop(code: number): Promise<never> {
  stopping ??= (async () => {
    for (const child of children) child.kill();
    await Promise.race([Promise.all(children.map((child) => child.exited)), Bun.sleep(10_000)]);
    for (const child of children) if (child.exitCode === null) child.kill(9);
    process.exit(code);
  })();
  return stopping;
}
process.on("SIGINT", () => void stop(0));
process.on("SIGTERM", () => void stop(0));

const code = await Promise.race(children.map((child) => child.exited));
if (!stopping) say("A process stopped, shutting the rest down.");
await stop(code || 1);
