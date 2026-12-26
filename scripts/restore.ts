/**
 * Goes back to a backup: `bun scripts/restore.ts backups/plucksight-2026-12-25-073512`. Stop Plucksight
 * first. What is there now is moved aside, not deleted.
 */
import { resolve } from "node:path";
import { ROOT, run, say } from "./lib.ts";

const [backup, ...rest] = process.argv.slice(2);
if (!backup || rest.length > 0) {
  say("Which backup? For example: bun scripts/restore.ts backups/plucksight-2026-12-25-073512");
  process.exit(2);
}
await run(["bun", "src/cli.ts", "restore", resolve(backup)], resolve(ROOT, "apps/api"), {
  DATA_DIR: resolve(ROOT, process.env["DATA_DIR"] || "data"),
});
