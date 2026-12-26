import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../src/config.ts";
import { install } from "../src/install.ts";

const ROOT = join(import.meta.dir, "..", "..", "..");

let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "plucksight-install-"));
});
afterEach(() => rm(folder, { recursive: true }));

const settings = async (): Promise<Record<string, string>> =>
  Object.fromEntries(
    (await readFile(join(folder, ".env"), "utf8"))
      .split("\n")
      .filter((line) => line && !line.startsWith("#"))
      .map((line) => line.split("=") as [string, string]),
  );

test("a new folder gets a compose file and secrets that the server accepts", async () => {
  expect(await install(folder)).toEqual({ compose: true, env: true });
  const env = await settings();
  expect(loadConfig(env)).toMatchObject({ publicServer: false, ytdlpEnabled: false });
  expect(new Set(Object.values(env)).size).toBe(3);
  if (process.platform !== "win32")
    expect((await stat(join(folder, ".env"))).mode & 0o777).toBe(0o600);
});

test("what is there already stays, because new secrets would lock everybody's keys", async () => {
  await install(folder);
  const before = await settings();
  await writeFile(join(folder, "compose.yaml"), "mine");
  expect(await install(folder)).toEqual({ compose: false, env: false });
  expect(await settings()).toEqual(before);
  expect(await readFile(join(folder, "compose.yaml"), "utf8")).toBe("mine");
});

interface Compose {
  name: string;
  services: Record<string, Record<string, unknown>>;
}

test("the ready-made images run exactly like the ones built from source", async () => {
  const read = async (file: string): Promise<Compose> => {
    const text = await readFile(join(ROOT, file), "utf8");
    // What to do about a missing secret differs.
    return Bun.YAML.parse(text.replaceAll(/:\?[^}]+/g, ":?")) as Compose;
  };
  const built = await read("compose.yaml");
  const images = await read("docker/compose.images.yaml");
  // With the same name a new installation would open the data of an old one, with the wrong secrets.
  expect([built.name, images.name]).toEqual(["fretsight", "plucksight"]);
  images.name = built.name;
  for (const service of Object.values(built.services)) delete service["build"];
  for (const service of Object.values(images.services)) {
    expect(service["image"]).toStartWith("ghcr.io/jondmarien/plucksight");
    delete service["image"];
  }
  expect(images).toEqual(built);
});
