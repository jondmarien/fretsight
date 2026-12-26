import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./lib.ts";
import { NOTICES_FILE, notices, shippedPackages } from "./notices.ts";

const read = (path: string): string => readFileSync(path, "utf8").replaceAll("\r\n", "\n");

test("the notices are up to date (bun run gen:notices)", () => {
  // Compared first by package, because that says what is missing.
  const file = read(NOTICES_FILE);
  const missing = shippedPackages().filter(
    ({ name, version }) => !file.includes(`\n${name} ${version} (`),
  );
  expect(missing.map(({ name }) => name)).toEqual([]);
  expect(file === notices()).toBe(true);
});

test("the file has our own licence, and a full text for a package that forgot its own", () => {
  const file = read(NOTICES_FILE);
  const notice = /^Required Notice: .+$/m.exec(read(join(ROOT, "LICENSE")))?.[0] ?? "missing";
  expect(file).toContain(notice);
  expect(file).toContain("https://polyformproject.org/licenses/noncommercial/1.0.0");
  const drizzle = file.slice(file.search(/^drizzle-orm /m));
  expect(drizzle.slice(0, 1000)).toContain("TERMS AND CONDITIONS FOR USE, REPRODUCTION");
});

test("both Docker images have our licence", () => {
  for (const name of ["app", "worker"])
    expect(read(join(ROOT, "docker", `${name}.Dockerfile`))).toMatch(/^COPY .*\bLICENSE\b/m);
});

test("nothing that ships has a licence we have not looked at", () => {
  const known = /^\(?(MIT|ISC|0BSD|BSD-[23]-Clause|Apache-2\.0|MPL-2\.0|OFL-1\.1|Unlicense)\b/;
  const others = shippedPackages().filter(({ licence }) => !known.test(licence));
  expect(others.map(({ name, licence }) => `${name}: ${licence}`)).toEqual([]);
});

test("every part of the project names the same licence", () => {
  const licence = "PolyForm-Noncommercial-1.0.0";
  for (const part of ["", "apps/web", "apps/api", "packages/schema", "packages/score", "e2e"])
    expect(JSON.parse(read(join(ROOT, part, "package.json")))).toMatchObject({ license: licence });
  expect(read(join(ROOT, "apps/worker/pyproject.toml"))).toContain(`license = "${licence}"`);
  expect(read(join(ROOT, "LICENSE"))).toContain("# PolyForm Noncommercial License 1.0.0");
});
