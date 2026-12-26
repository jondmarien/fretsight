import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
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
  for (const [, file] of makefile.matchAll(/(?<=^\t.*)\b((?:scripts|apps)\/\S+\.ts)/gm))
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
  expect(dry("test-e2e", "ONLY=lyrics")).toContain("--trace off lyrics");
});

test.skipIf(!has("make"))("a script gets a path exactly as it was typed", async () => {
  const folder = await mkdtemp(join(tmpdir(), "fretsight-make-"));
  try {
    const script = join(folder, "print.ts");
    const extra = join(folder, "extra.mk");
    await Bun.write(script, "console.log(JSON.stringify(process.argv.slice(2)));");
    const lines = ["TO", "FROM", "EMAIL"].map(
      (name) =>
        `print-${name}:\n\t@bun scripts/pass.ts ${name} "${script.replaceAll("\\", "/")}" --flag\n`,
    );
    await Bun.write(extra, lines.join("\n"));
    const given = (name: string, ...args: string[]): unknown => {
      const command = ["make", "-s", "-f", "Makefile", "-f", extra, `print-${name}`, ...args];
      const { stdout, stderr } = Bun.spawnSync(command, { cwd: ROOT });
      expect(stderr.toString()).toBe("");
      return JSON.parse(stdout.toString().trim().split("\n").at(-1) ?? "");
    };
    for (const name of ["TO", "FROM", "EMAIL"]) {
      // With a drive, because Git's shell on Windows turns a path from the root into a Windows path.
      for (const value of ["D:/Archive$2026", "E:/my $(backups) `x` 'y' & %z%", "$HOME"])
        expect(given(name, `${name}=${value}`)).toEqual(["--flag", value]);
      expect(given(name)).toEqual(["--flag"]);
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
