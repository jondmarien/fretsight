import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { BackupError, createBackup, restoreBackup, type Summary } from "./backup.ts";
import { ConfigError, loadDataDir } from "./config.ts";
import { type Db, openDatabase } from "./db/client.ts";
import { runMigrations } from "./db/migrate.ts";
import { install } from "./install.ts";
import { createInvite } from "./invites.ts";
import { resetPassword } from "./passwords.ts";

const USAGE = `Usage:
  bun src/cli.ts invite                  Prints a new invite code. It works once.
  bun src/cli.ts reset-password <email>  Prints a new password and signs the account out everywhere.
  bun src/cli.ts backup <folder>         Puts a new backup in this folder. The server may be running.
      --no-audio                         Leaves the recordings out, which makes it small.
  bun src/cli.ts restore <backup>        Goes back to a backup. Stop the server first.
  bun src/cli.ts setup <folder>          Puts a compose.yaml and a .env with new secrets there, for Docker.
`;

function findDataDir(mayBeNew: boolean): string {
  const dataDir = loadDataDir(process.env);
  process.stderr.write(`Data folder: ${dataDir}\n`);
  if (!mayBeNew && !existsSync(join(dataDir, "fretsight.db")))
    throw new ConfigError(
      "There is no Plucksight database here. Set DATA_DIR to the right folder.",
    );
  return dataDir;
}

async function withDatabase(
  mayCreate: boolean,
  use: (db: Db) => void | Promise<void>,
): Promise<void> {
  const dataDir = findDataDir(mayCreate);
  const file = join(dataDir, "fretsight.db");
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

const plural = (count: number, one: string): string => `${count} ${one}${count === 1 ? "" : "s"}`;
const contents = ({ accounts, songs, files, bytes }: Summary): string =>
  `${plural(accounts, "account")}, ${plural(songs, "song")}, ${plural(files, "audio file")} (${Math.ceil(bytes / 1024 / 1024)} MB)`;

async function backup(folder: string, audio: boolean): Promise<void> {
  const into = resolve(folder);
  const summary = await createBackup({ dataDir: findDataDir(false), into, audio, now: Date.now() });
  process.stdout.write(`${summary.folder}\n`);
  process.stderr.write(
    `Saved ${contents(summary)}.
Keep a copy on another disk. Keep your .env file too, but somewhere else: its SECRETS_KEY opens the saved OpenAI keys.
Whoever has the backup has everybody's songs, so treat it like a password.
`,
  );
}

async function restore(folder: string): Promise<void> {
  const from = resolve(folder);
  const result = await restoreBackup({ dataDir: findDataDir(true), from, now: Date.now() });
  process.stderr.write(
    `Restored ${contents(result)}, as of ${new Date(result.createdAt).toLocaleString()}.
Everybody has to sign in again. Passwords and invites are those of the backup.
${result.spendingKept ? "" : "The old database could not be read, so what Plucky has cost since the backup is not counted.\n"}${result.replaced ? `What was here before is in ${result.replaced}\nDelete that folder when you no longer need it.\n` : ""}`,
  );
}

async function setUp(folder: string): Promise<void> {
  const made = await install(folder);
  const line = (name: string, isNew: boolean): string =>
    isNew ? `Wrote ${name}.` : `${name} was there already and stays as it is.`;
  process.stderr.write(
    `${line("compose.yaml", made.compose)}
${line(".env", made.env)}

Start it:              docker compose up -d
Get an invite code:    docker compose exec app plucksight invite
Then open:             http://localhost:8787
`,
  );
}

const [command, ...rest] = process.argv.slice(2);
const args = rest.filter((arg) => !arg.startsWith("--"));
const flags = rest.filter((arg) => arg.startsWith("--"));
const isNoAudio = (flag: string): boolean => flag === "--no-audio";
const [target] = args;
try {
  if (command === "invite" && rest.length === 0) {
    // The first invite usually comes before the first start of the server.
    await withDatabase(true, printInvite);
  } else if (command === "reset-password" && target && rest.length === 1) {
    await withDatabase(false, (db) => printNewPassword(db, target));
  } else if (command === "backup" && target && args.length === 1 && flags.every(isNoAudio)) {
    await backup(target, flags.length === 0);
  } else if (command === "restore" && target && rest.length === 1) {
    await restore(target);
  } else if (command === "setup" && target && rest.length === 1) {
    await setUp(resolve(target));
  } else {
    process.stderr.write(USAGE);
    process.exitCode = 2;
  }
} catch (error) {
  if (!(error instanceof ConfigError || error instanceof BackupError)) throw error;
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
