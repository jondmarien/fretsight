/**
 * Runs a script with something the user gave to make: `bun scripts/pass.ts TO scripts/backup.ts`. The
 * Makefile puts it in the environment, because on a command line make, sh and cmd each change some
 * characters, such as the `$` in the name of a folder.
 */
import { ROOT, run } from "./lib.ts";

const [name = "", ...command] = process.argv.slice(2);
const value = process.env[name];
await run(["bun", ...command, ...(value ? [value] : [])], ROOT);
