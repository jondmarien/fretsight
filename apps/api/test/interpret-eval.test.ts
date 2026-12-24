import { expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const recordings = join(root, "../../docs/research/astra-experiment/evidence");

async function run(...args: string[]) {
  const preload = ["--preload", join(import.meta.dir, "fake-openai-preload.ts")];
  const script = join(root, "scripts", "interpret-eval.ts");
  const child = Bun.spawn([process.execPath, "--no-env-file", ...preload, script, ...args], {
    env: { ...process.env, OPENAI_API_KEY: "sk-made-up" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [code, out, errors] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { code, out, errors };
}

test("without --live it only measures", async () => {
  const { code, out } = await run(recordings);
  expect(code).toBe(0);
  expect(out).toContain("Nothing was sent.");
  expect(out.split("\n").filter((line) => line.includes("%"))).toHaveLength(11);
}, 30_000);

test("--live needs a limit and a folder", async () => {
  expect((await run("--live", "--out", "x", recordings)).code).toBe(2);
  expect((await run("--live", "--max-usd", "0", "--out", "x", recordings)).code).toBe(2);
  expect((await run("--live", "--max-usd", "1", recordings)).code).toBe(2);
}, 30_000);

test("--live writes answers, stops at the limit, and does not ask twice", async () => {
  const out = await mkdtemp(join(tmpdir(), "fretsight-eval-"));
  try {
    // Room for the worst case of a few files; the first is about ten cents.
    const first = await run("--live", "--max-usd", "0.13", "--out", out, recordings);
    expect(first.code).toBe(0);
    expect(first.out).toContain("astra_over_cap");
    const answers = (await readdir(out)).filter((name) => name.endsWith(".json"));
    expect(answers.length).toBeGreaterThan(0);
    expect(answers.length).toBeLessThan(10);
    expect(await Bun.file(join(out, answers[0] ?? "")).json()).toMatchObject({
      chords: [{ startBeat: 0, symbol: "Em" }],
      falseNotes: [],
    });
    const second = await run("--live", "--max-usd", "5", "--out", out, recordings);
    expect(second.out.match(/already answered/g)).toHaveLength(answers.length);
    expect((await readdir(out)).filter((name) => name.endsWith(".json"))).toHaveLength(10);
  } finally {
    await rm(out, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}, 60_000);
