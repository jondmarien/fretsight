/** Prints a new single-use invite code: `bun scripts/invite.ts`. */
import { resolve } from "node:path";
import { ROOT, run } from "./lib.ts";

await run(["bun", "src/cli.ts", "invite"], resolve(ROOT, "apps/api"), {
  DATA_DIR: resolve(ROOT, process.env["DATA_DIR"] ?? "data"),
});
