/** Lists the commands of the Makefile: `make`, or `bun scripts/help.ts` without make. */
import { join } from "node:path";
import { ROOT, say } from "./lib.ts";

export interface Command {
  group: string;
  name: string;
  description: string;
}

/** Reads `name: needs ## what it does` below `##@ group`. */
export function commandsIn(makefile: string): Command[] {
  let group = "";
  return makefile.split(/\r?\n/).flatMap((line): Command[] => {
    group = /^##@ (.+)/.exec(line)?.[1] ?? group;
    const [, name, description] = /^([\w-]+):[^=]*?## (.+)/.exec(line) ?? [];
    return name && description ? [{ group, name, description }] : [];
  });
}

if (import.meta.main) {
  const commands = commandsIn(await Bun.file(join(ROOT, "Makefile")).text());
  const width = Math.max(...commands.map(({ name }) => name.length));
  for (const [group, items] of Map.groupBy(commands, (command) => command.group)) {
    say(`\n${group}`);
    for (const { name, description } of items) say(`  make ${name.padEnd(width)}  ${description}`);
  }
}
