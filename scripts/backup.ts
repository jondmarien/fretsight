/**
 * Backs up all accounts, songs and audio: `bun scripts/backup.ts`, also while Plucksight is running.
 * Name a folder to put it somewhere else than `backups`, for example on another disk. Add `--no-audio`
 * to leave the recordings out.
 */
import { resolve } from "node:path";
import { ROOT, run } from "./lib.ts";

const args = process.argv.slice(2);
const folder = args.find((arg) => !arg.startsWith("--"));
await run(
  [
    "bun",
    "src/cli.ts",
    "backup",
    folder ? resolve(folder) : resolve(ROOT, "backups"),
    ...args.filter((arg) => arg !== folder),
  ],
  resolve(ROOT, "apps/api"),
  { DATA_DIR: resolve(ROOT, process.env["DATA_DIR"] || "data") },
);
