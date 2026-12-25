import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { commandsIn } from "./help.ts";
import { has, ROOT } from "./lib.ts";

const makefile = await Bun.file(join(ROOT, "Makefile")).text();
const commands = commandsIn(makefile);
const names = commands.map(({ name }) => name);

test("every command is in the list, once, and is never taken for a file", () => {
  const targets = [...makefile.matchAll(/^([\w-]+):(?!=)/gm)].map(([, name]) => name);
  const phony = [...makefile.matchAll(/^\.PHONY: (.+)$/gm)].flatMap(([, all]) => all!.split(" "));
  expect(names).toEqual(targets as string[]);
  expect(new Set(names).size).toBe(names.length);
  expect(phony.toSorted()).toEqual(names.toSorted());
});

test("everything they run exists", async () => {
  const { scripts } = (await Bun.file(join(ROOT, "package.json")).json()) as { scripts: object };
  for (const [, file] of makefile.matchAll(/^\t.*?bun ((?:scripts|apps)\/\S+\.ts)/gm))
    expect(existsSync(join(ROOT, file!))).toBe(true);
  for (const [, script] of makefile.matchAll(/^\t.*?bun run (\S+)/gm))
    expect(Object.keys(scripts)).toContain(script!);
});

test("lines work in cmd as well as in sh", () => {
  const lines = makefile.split("\n").filter((line) => line.startsWith("\t"));
  for (const line of lines) expect(line.replaceAll("&&", "")).not.toMatch(/['`;|<>&\\]|\$\$/);
});

test.skipIf(!has("make"))("make understands every command and passes on what it is given", () => {
  const dry = (...args: string[]): string => {
    const { stdout, stderr, exitCode } = Bun.spawnSync(["make", "-n", ...args], { cwd: ROOT });
    expect(`${stderr.toString()}${exitCode}`).toBe("0");
    return stdout.toString();
  };
  for (const name of names) expect(dry(name)).not.toBe("");
  expect(dry("backup", "TO=E:/my backups")).toContain('backup.ts "E:/my backups"');
  expect(dry("restore", "FROM=backups/x")).toContain('restore.ts "backups/x"');
  expect(dry("test-e2e", "ONLY=lyrics")).toContain("--trace off lyrics");
});
