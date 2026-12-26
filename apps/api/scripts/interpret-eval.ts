import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { planInterpretation, runInterpretation } from "../src/astra/interpret/run.ts";
import { Ledger } from "../src/astra/ledger.ts";
import { OpenAiClient } from "../src/astra/openai.ts";
import { toNanos, toUsd } from "../src/astra/prices.ts";
import { type AstraDeps, type PaidAccount, worstCost } from "../src/astra/session.ts";
import { apiKeyFrom } from "../src/config.ts";
import { openDatabase } from "../src/db/client.ts";
import { runMigrations } from "../src/db/migrate.ts";
import { createLogger } from "../src/log.ts";
import {
  type EvidenceFile,
  listEvidence,
  readEvidence,
  verboseEvidence,
} from "./recorded-evidence.ts";

const USAGE = `Usage: bun scripts/interpret-eval.ts [--live --max-usd <dollars> --out <folder>] <file or folder>...

Without --live nothing is sent and nothing is spent: it prints how large each request would be and
the most it could cost.

  --live      Ask the real model. Needs OPENAI_API_KEY, --max-usd and --out.
  --max-usd   Limit for this run. A request that could go over it is not sent.
  --out       Folder for one answer per file, as { chords, falseNotes, ... }, and a spending report.
              Files that already have an answer there are skipped.
`;
/** Rough, and the same for both formats, so the ratio is what counts. */
const CHARACTERS_PER_TOKEN = 2.5;

const print = (line: string): void => void process.stdout.write(`${line}\n`);

function fail(message: string): never {
  process.stderr.write(`${message}\n\n${USAGE}`);
  process.exit(2);
}

interface Size {
  notes: number;
  before: number;
  after: number;
  whole: number;
  worst: number;
}

function measure({ recording, request }: EvidenceFile): Size {
  const requests = planInterpretation(request, null).passages.map((item) => item.request);
  const total = (of: (item: (typeof requests)[number]) => number): number =>
    requests.reduce((sum, item) => sum + of(item), 0);
  return {
    notes: request.notes.length,
    before: verboseEvidence(recording).length,
    after: total(({ messages }) => messages.at(-1)?.content.length ?? 0),
    whole: total(({ messages }) => messages.reduce((sum, { content }) => sum + content.length, 0)),
    worst: total(worstCost),
  };
}

function dryRun(files: EvidenceFile[]): void {
  const tokens = (characters: number): string =>
    Math.round(characters / CHARACTERS_PER_TOKEN).toString();
  const row = (name: string, cells: string[]): void =>
    print(name.padEnd(26) + cells.map((cell) => cell.padStart(12)).join(""));
  const line = (name: string, { notes, before, after, whole, worst }: Size): void =>
    row(name, [
      String(notes),
      tokens(before),
      tokens(after),
      `${Math.round((after / before) * 100)} %`,
      tokens(whole),
      `$${toUsd(worst).toFixed(3)}`,
    ]);

  row("evidence", ["notes", "old tokens", "new tokens", "new/old", "with rules", "worst case"]);
  const sizes = files.map(measure);
  sizes.forEach((size, i) => line(files[i]?.name ?? "", size));
  const sum = (key: keyof Size): number => sizes.reduce((total, size) => total + size[key], 0);
  line("all", {
    notes: sum("notes"),
    before: sum("before"),
    after: sum("after"),
    whole: sum("whole"),
    worst: sum("worst"),
  });
  print(`Tokens are characters / ${CHARACTERS_PER_TOKEN}. Nothing was sent.`);
}

async function liveRun(files: EvidenceFile[], out: string, maxUsd: number): Promise<void> {
  const apiKey = apiKeyFrom(process.env) ?? fail("OPENAI_API_KEY is not set.");
  await mkdir(out, { recursive: true });
  const report = join(out, `spending-${Date.now()}.txt`);
  const { db, close } = openDatabase(":memory:");
  runMigrations(db);
  const calls: unknown[] = [];
  const deps: AstraDeps = {
    client: new OpenAiClient(fetch),
    ledger: new Ledger(db, Date.now),
    log: createLogger((entry) => void calls.push(JSON.parse(entry))),
  };
  const account: PaidAccount = { userId: null, payer: "server", cap: toNanos(maxUsd), apiKey };
  const spending: { name: string; outcome: string; costUsd: number }[] = [];
  try {
    for (const { name, request } of files) {
      const answer = Bun.file(join(out, `${name}.json`));
      if (await answer.exists()) {
        print(`${name}: already answered`);
        continue;
      }
      // Sent without a name: the recordings are named after their chords.
      const outcome = await runInterpretation(deps, account, {
        evidence: request,
        recording: null,
        song: null,
      });
      if (outcome.ok) {
        const { interpretation, tips } = outcome.value;
        await Bun.write(answer, JSON.stringify({ ...interpretation, tips }));
      }
      const { costUsd } = outcome;
      const result = outcome.ok ? "answered" : outcome.code;
      spending.push({ name, outcome: result, costUsd });
      print(`${name}: ${result}, $${costUsd.toFixed(4)}`);
      // After every file, so that stopping the script loses nothing.
      await Bun.write(report, JSON.stringify({ spending, calls }, null, 2));
      // A bad key or a used-up limit would stop every other file too.
      if (!outcome.ok && outcome.code !== "astra_failed") break;
    }
  } finally {
    close();
  }
  const total = spending.reduce((sum, { costUsd }) => sum + costUsd, 0);
  print(`Spent $${total.toFixed(4)} of at most $${maxUsd.toFixed(2)}.`);
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    live: { type: "boolean", default: false },
    "max-usd": { type: "string" },
    out: { type: "string" },
  },
});
if (positionals.length === 0) fail("Name at least one evidence file or folder.");
const files = await Promise.all((await listEvidence(positionals)).map(readEvidence));
if (files.length === 0) fail("There are no .json files there.");
if (new Set(files.map((file) => file.name)).size !== files.length)
  fail("Two evidence files have the same name.");
if (values.live) {
  const maxUsd = Number(values["max-usd"]);
  if (!(maxUsd > 0)) fail("--live needs --max-usd with an amount above 0.");
  if (!values.out) fail("--live needs --out.");
  await liveRun(files, values.out, maxUsd);
} else dryRun(files);
