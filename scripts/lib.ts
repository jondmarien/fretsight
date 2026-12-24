/** Helpers shared by the setup and dev scripts. They run on Windows, Linux and macOS. */
import { join, resolve } from "node:path";

export const ROOT = resolve(import.meta.dir, "..");
export const ENV_FILE = join(ROOT, ".env");
export const WORKER_DIR = join(ROOT, "apps", "worker");

export const say = (message: string): void => void process.stdout.write(`${message}\n`);

export function has(command: string): boolean {
  return Bun.which(command) !== null;
}

/** Sets one variable in the text of a `.env` file and leaves every other line alone. */
export function withSetting(env: string, name: string, value: string): string {
  const line = new RegExp(`^${name}=.*$`, "m");
  if (line.test(env)) return env.replace(line, `${name}=${value}`);
  return `${env}${env === "" || env.endsWith("\n") ? "" : "\n"}${name}=${value}\n`;
}

/** Runs a command with inherited output and exits on failure. */
export async function run(
  command: string[],
  cwd = ROOT,
  env: Record<string, string> = {},
): Promise<void> {
  say(`\n> ${command.join(" ")}`);
  const child = Bun.spawn(command, {
    cwd,
    env: { ...process.env, ...env },
    stdio: ["inherit", "inherit", "inherit"],
  });
  const code = await child.exited;
  if (code !== 0) {
    say(`Failed with exit code ${code}.`);
    process.exit(code);
  }
}
