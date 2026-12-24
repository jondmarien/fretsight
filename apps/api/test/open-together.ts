/**
 * Run by `database.test.ts` in several processes: `bun open-together.ts <folder> <startAt> <rounds>`.
 * All of them open the same new database at the same moment, once per round.
 */
import { join } from "node:path";
import { openDatabase } from "../src/db/client.ts";
import { runMigrations } from "../src/db/migrate.ts";
import { createInvite } from "../src/invites.ts";

const ROUND_MS = 60;
const [folder = "", startAt, rounds] = process.argv.slice(2);

for (let round = 0; round < Number(rounds); round++) {
  while (Date.now() < Number(startAt) + round * ROUND_MS);
  const { db, close } = openDatabase(join(folder, `${round}.db`));
  runMigrations(db);
  createInvite(db, Date.now());
  close();
}
