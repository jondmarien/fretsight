import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { applyEdits, toSharedSong } from "@fretsight/score";
import { createApp } from "./app.ts";
import { ConfigError, loadConfig } from "./config.ts";
import { openDatabase } from "./db/client.ts";
import { runMigrations } from "./db/migrate.ts";
import { user } from "./db/schema.ts";
import { maxWorkerBodyBytes } from "./jobs/routes.ts";
import { createLogger, errorFields } from "./log.ts";
import { MediaStore } from "./media/store.ts";
import { startSweeper } from "./media/sweeper.ts";

const SHUTDOWN_MS = 5000;
/** Longer than a lease request may wait, or Bun would close those connections. */
const IDLE_TIMEOUT_S = 60;

/** The worker reads the same variable. */
const showDebug = process.env["LOG_LEVEL"] === "DEBUG";
const log = createLogger((line) => process.stdout.write(`${line}\n`), showDebug);

function start(): void {
  const config = loadConfig(process.env);
  mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
  const database = openDatabase(join(config.dataDir, "fretsight.db"));
  runMigrations(database.db);
  const store = new MediaStore(join(config.dataDir, "media"));
  const { app, jobs, signal } = createApp({
    config,
    db: database.db,
    store,
    log,
    applyEdits,
    toSharedSong,
  });
  const stopSweeper = startSweeper({ db: database.db, store, jobs, now: Date.now }, log);

  const server = Bun.serve({
    fetch: app.fetch,
    hostname: config.host,
    port: config.port,
    development: false,
    idleTimeout: IDLE_TIMEOUT_S,
    // Routes enforce their own limits with a proper error message. This one only backs them up.
    maxRequestBodySize:
      2 * Math.max(config.maxUploadBytes, maxWorkerBodyBytes(config.maxDurationMs)),
  });
  log.info("listening", { port: server.port, origin: config.publicOrigin });
  if (!database.db.select({ id: user.id }).from(user).limit(1).get())
    log.info(
      "no accounts yet: run `bun scripts/invite.ts` for the first invite code, or with Docker `docker compose exec app bun apps/api/src/cli.ts invite`",
    );

  let stopping = false;
  const stop = async (): Promise<void> => {
    if (stopping) return;
    stopping = true;
    stopSweeper();
    signal.close();
    const force = setTimeout(() => void server.stop(true), SHUTDOWN_MS);
    await server.stop();
    clearTimeout(force);
    database.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void stop());
  process.on("SIGTERM", () => void stop());
}

try {
  start();
} catch (error) {
  if (error instanceof ConfigError) process.stderr.write(`${error.message}\n`);
  else log.error("could not start", errorFields(error));
  process.exit(1);
}
