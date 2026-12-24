import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { ConfigError, loadDataDir } from "./config.ts";
import { type Db, openDatabase } from "./db/client.ts";
import { runMigrations } from "./db/migrate.ts";
import { createInvite } from "./invites.ts";
import { resetPassword } from "./passwords.ts";

const USAGE = `Usage:
  bun src/cli.ts invite                  Prints a new invite code. It works once.
  bun src/cli.ts reset-password <email>  Prints a new password and signs the account out everywhere.
`;

async function withDatabase(
  mayCreate: boolean,
  use: (db: Db) => void | Promise<void>,
): Promise<void> {
  const dataDir = loadDataDir(process.env);
  const file = join(dataDir, "fretsight.db");
  process.stderr.write(`Data folder: ${dataDir}\n`);
  if (!mayCreate && !existsSync(file))
    throw new ConfigError("There is no Fretsight database here. Set DATA_DIR to the right folder.");
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const { db, close } = openDatabase(file);
  try {
    runMigrations(db);
    await use(db);
  } finally {
    close();
  }
}

function printInvite(db: Db): void {
  const { code, expiresAt } = createInvite(db, Date.now());
  process.stdout.write(`${code}\n`);
  process.stderr.write(`Valid until ${new Date(expiresAt).toISOString()}.\n`);
}

async function printNewPassword(db: Db, email: string): Promise<void> {
  const password = await resetPassword(db, email, Date.now());
  if (password) {
    process.stdout.write(`${password}\n`);
  } else {
    process.stderr.write("No account has this email.\n");
    process.exitCode = 1;
  }
}

const [command, ...args] = process.argv.slice(2);
const [email] = args;
try {
  if (command === "invite" && args.length === 0) {
    // The first invite usually comes before the first start of the server.
    await withDatabase(true, printInvite);
  } else if (command === "reset-password" && email && args.length === 1) {
    await withDatabase(false, (db) => printNewPassword(db, email));
  } else {
    process.stderr.write(USAGE);
    process.exitCode = 2;
  }
} catch (error) {
  if (!(error instanceof ConfigError)) throw error;
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
