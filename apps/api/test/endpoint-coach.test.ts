import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { CoachReplySchema, type CoachRequest, type SongAnalysis } from "@fretsight/schema";
import { ownAiRequest } from "../src/astra/coach/own-ai.ts";
import { astraCall, song as songs } from "../src/db/schema.ts";
import { evidence, note, reply as reading } from "./astra-samples.ts";
import { chatError, completion, FakeEndpoint } from "./fake-endpoint.ts";
import {
  type Client,
  createHarness,
  demoSong,
  type Harness,
  ORIGIN,
  readySong,
} from "./harness.ts";

let ai: FakeEndpoint;
let harness: Harness;
let owner: Client;
let id: string;
beforeEach(async () => {
  ai = new FakeEndpoint();
  harness = await createHarness({
    config: { publicServer: false },
    deps: { endpointFetcher: ai.fetch },
  });
  ({ owner, id } = await readySong(harness));
  await connect();
});
afterEach(() => harness[Symbol.asyncDispose]());

const connect = (changes: object = {}) =>
  owner.json("PUT", "/api/astra/endpoint", {
    url: "http://localhost:11434/v1",
    model: "small:4b",
    checkSongs: false,
    ...changes,
  });
const question = (changes: Partial<CoachRequest> = {}): CoachRequest => ({
  revision: 1,
  arrangement: "original",
  message: "Make this easier",
  range: { startBar: 1, endBar: 3 },
  history: [],
  ...changes,
});
const ask = (changes: Partial<CoachRequest> = {}) =>
  owner.json("POST", `/api/songs/${id}/coach`, question(changes));
const coaching = (changes: object = {}) => ({
  onTopic: true,
  text: "Here you go.",
  summary: "Fewer notes",
  bars: [],
  chords: [],
  ...changes,
});
const easyBar = { bar: 2, beats: ["0+4 6:3p 3:0i", "4+4 4:0p 2:1m", "8+8 down 6:3 5:2 4:0 1:3"] };
const badBar = { bar: 2, beats: ["0+99 6:3p"] };
const parsed = async (response: Response) => {
  expect(response.status).toBe(200);
  return CoachReplySchema.parse(await response.json());
};
const errorCode = async (response: Response) =>
  ((await response.json()) as { error: { code: string } }).error.code;

describe("the coach with an own AI", () => {
  test("proposes a change that passed the same checks, for no money and without the ledger", async () => {
    ai.next(
      completion(`Sure!\n\`\`\`json\n${JSON.stringify(coaching({ bars: [easyBar] }))}\n\`\`\``),
    );
    const reply = await parsed(await ask());
    expect(reply).toMatchObject({ text: "Here you go.", costUsd: 0 });
    const edits = reply.proposal?.edits ?? [];
    expect(edits).toMatchObject([{ type: "replaceBars", startBar: 1 }]);
    expect(harness.db.select().from(astraCall).all()).toEqual([]);
    const accepted = await owner.json("PATCH", `/api/songs/${id}`, { revision: 1, edits });
    expect(accepted.status).toBe(200);
  });

  test("a refused proposal gets one more try, and the song and question are in it again", async () => {
    ai.next(completion(coaching({ bars: [badBar] })), completion(coaching({ bars: [easyBar] })));
    expect((await parsed(await ask())).proposal).not.toBeNull();
    const [, second] = ai.sent;
    expect(second?.body.messages.map(({ role }) => role)).toEqual(["system", "user"]);
    const text = second?.body.messages[1]?.content ?? "";
    for (const part of ["TAB of the", "Make this easier", "0+99", "longer than its 16 sixteenths"])
      expect(text).toContain(part);
  });

  test("two bad tries leave the text, and say that nothing can be applied", async () => {
    ai.next(completion(coaching({ bars: [badBar] })), completion(coaching({ bars: [badBar] })));
    const reply = await parsed(await ask());
    expect(reply.proposal).toBeNull();
    expect(reply.text).toContain("did not pass the app's checks");
  });

  test("notes from another chord are sent back, because small models copy the example", async () => {
    // Bar 3 is an E, which is a D shape above the capo. These are the notes of a G shape.
    const other = { bar: 3, beats: ["0+4 6:3p 1:3a", "4+4 3:0i", "8+4 4:0p 2:0m", "12+4 3:0i"] };
    const right = { bar: 3, beats: ["0+4 4:0p 1:2a", "4+4 3:2i", "8+8 4:0p 2:3m"] };
    ai.next(completion(coaching({ bars: [other] })), completion(coaching({ bars: [right] })));
    expect((await parsed(await ask())).proposal).not.toBeNull();
    expect(ai.sent[1]?.body.messages[1]?.content).toContain(
      "Bar 3: most of these notes do not belong to its chord, E",
    );
    // With the chord changed as well, they are what was asked for.
    ai.next(completion(coaching({ bars: [other], chords: [{ bar: 3, start: 0, symbol: "A" }] })));
    expect((await parsed(await ask())).proposal?.edits).toHaveLength(2);
    expect(ai.sent).toHaveLength(3);
  });

  test("a claim to have changed something is put right when nothing changed", async () => {
    const same = ownBars(demoSong(), 1);
    ai.next(completion(coaching({ text: "I made it easier.", bars: [same] })));
    const reply = await parsed(await ask());
    expect(reply).toEqual({
      text: "I made it easier.\n\nNothing in the tab was changed.",
      proposal: null,
      costUsd: 0,
    });
    ai.next(completion(coaching({ text: "It is a G chord." })));
    expect((await parsed(await ask())).text).toBe("It is a G chord.");
  });

  test("a manner that was refused is not tried again for the correction", async () => {
    ai.next(
      chatError(400, "unknown format"),
      completion(coaching({ bars: [badBar] })),
      completion(coaching({ bars: [easyBar] })),
    );
    await parsed(await ask());
    const [, second, third] = ai.sent.map(({ body }) => body.response_format);
    expect(third).toEqual(second);
  });

  test.each([
    ["endpoint_key", () => chatError(401, "no")],
    ["endpoint_model", () => chatError(404, "model not found")],
    ["endpoint_context", () => completion('{"onTopic":true,"te', "length")],
    ["astra_failed", () => completion("I would rather talk about the weather.")],
  ])("%s has its own answer, without the server's words", async (code, reply) => {
    ai.next(reply());
    const response = await ask();
    expect(response.status).toBe(424);
    expect(await response.clone().text()).not.toMatch(/SECRET|weather/);
    expect(await errorCode(response)).toBe(code);
  });

  test("a changed address ends the conversation with the old one", async () => {
    ai.next(async () => {
      await connect({ url: "http://other:1/v1" });
      return completion(coaching({ bars: [badBar] }));
    });
    const reply = await parsed(await ask());
    expect(reply.proposal).toBeNull();
    expect(ai.sent).toHaveLength(1);
  });
});

test("stopping ends the question at once, so that the next one can start", async () => {
  const gone = Promise.withResolvers<undefined>();
  const started = Promise.withResolvers<undefined>();
  ai.next(
    ({ signal }) =>
      new Promise((_, reject) => {
        started.resolve(undefined);
        signal?.addEventListener("abort", () => {
          gone.resolve(undefined);
          reject(signal.reason as Error);
        });
      }),
    completion(coaching({ text: "Second." })),
  );
  // Only a real server has a connection that can be closed.
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: harness.app.fetch });
  try {
    const send = (signal?: AbortSignal) =>
      fetch(`http://127.0.0.1:${server.port}/api/songs/${id}/coach`, {
        method: "POST",
        ...(signal && { signal }),
        headers: { cookie: owner.cookie, origin: ORIGIN, "content-type": "application/json" },
        body: JSON.stringify(question()),
      });
    const stop = new AbortController();
    const first = send(stop.signal).catch(() => "stopped");
    await started.promise;
    stop.abort();
    expect(await first).toBe("stopped");
    await gone.promise;
    expect(await parsed(await send())).toMatchObject({ text: "Second." });
  } finally {
    await server.stop(true);
  }
});

describe("what a small model is asked", () => {
  const ownRequest = (changes: Partial<CoachRequest> = {}, song = demoSong()) =>
    ownAiRequest(song, question(changes)).request;

  test("holds the bars and chords to what there is", () => {
    const { properties } = ownRequest().format.schema as {
      properties: Record<"bars" | "chords", { maxItems: number; items: { properties: Bars } }>;
    };
    interface Bars {
      bar: object;
      beats: { items: { pattern: string } };
      start: { enum: number[] };
      symbol: { pattern: string };
    }
    expect(properties.bars.maxItems).toBe(2);
    expect(properties.bars.items.properties.bar).toMatchObject({ minimum: 2, maximum: 3 });
    const beat = new RegExp(properties.bars.items.properties.beats.items.pattern);
    for (const good of ["0+2 6:3p 1:0a", "0.5+1.5 down 6:3 5:2/slide", "12+4 1:12m/harmonic"])
      expect(good).toMatch(beat);
    for (const bad of ["6:3p", "0+2 rest", "0+2", "0+2 7:1", "0+2 6:3p/tap"])
      expect(bad).not.toMatch(beat);
    const symbol = new RegExp(properties.chords.items.properties.symbol.pattern);
    for (const good of ["Bm", "F#m7", "D/F#", "N.C.", "Bbmaj7"]) expect(good).toMatch(symbol);
    for (const bad of ["A@0", "rest", "Bm 2"]) expect(bad).not.toMatch(symbol);
    expect(properties.chords.items.properties.start.enum).toContain(0);
  });

  test("stays small for a long song and a long conversation", () => {
    const song = demoSong();
    const times = 12;
    const long: SongAnalysis = {
      ...song,
      bars: repeated(song.bars, times, song.bars.length),
      arrangements: song.arrangements.map((item) => ({
        ...item,
        bars: repeated(item.bars, times, song.bars.length).map((bar, i) => ({
          ...bar,
          // No two bars alike, so none is left out as a repeat.
          beats: bar.beats.map((beat) => ({
            ...beat,
            notes: beat.notes.map((n) => ({ ...n, fret: i % 13 })),
          })),
        })),
      })),
    };
    const turn = { role: "player" as const, text: "x".repeat(3000) };
    const request = ownRequest(
      { range: null, history: Array.from({ length: 8 }, () => turn) },
      long,
    );
    const size = request.messages.reduce((sum, { content }) => sum + content.length, 0);
    // The instructions are about 6000 of it.
    expect(size).toBeLessThan(17_000);
    expect(request.maxOutputTokens).toBeLessThan(3500);
    expect(request.messages.some(({ content }) => content.includes("at most 8 bars"))).toBe(true);
  });
});

const repeated = <T extends { index: number }>(items: T[], times: number, length: number): T[] =>
  Array.from({ length: times }, (_, n) =>
    items.map((item) => ({ ...item, index: item.index + n * length })),
  ).flat();

/** A bar of the song as the coach would write it when it changes nothing. */
function ownBars(song: SongAnalysis, index: number) {
  const text = ownAiRequest(song, question()).request.messages[1]?.content ?? "";
  const line = text.split("\n").find((item) => item.startsWith(`${index + 1} (`)) ?? "";
  return { bar: index + 1, beats: line.replace(/^.*?\] /, "").split(" | ") };
}

describe("the song check with an own AI", () => {
  const measured = evidence({ beats: 8, notes: [note(0, 43, 0.9), note(1000, 47, 0.9)] });
  const analyse = async () => {
    const { id: songId } = await owner.upload();
    const lease = await harness.worker.lease(["analyze"]);
    const response = await harness.worker.job(lease, "POST", "interpret", JSON.stringify(measured));
    return { response, song: await owner.song(songId) };
  };

  test("is off unless somebody switches it on, and then the song says nothing about it", async () => {
    const { response, song } = await analyse();
    expect(response.status).toBe(204);
    expect(ai.sent).toEqual([]);
    expect(song.astra).toBeNull();
  });

  test("is used when it is on, and costs nothing", async () => {
    await connect({ checkSongs: true });
    ai.next(completion(reading({ chords: ["0 G", "4 C"], tips: ["Keep the bass steady."] })));
    const { response } = await analyse();
    expect(response.status).toBe(200);
    expect(ai.sent).toHaveLength(1);
    const run = harness.db.select().from(songs).all().at(-1)?.astra;
    expect(run).toMatchObject({ outcome: "used", costUsd: 0, tips: ["Keep the bass steady."] });
  });

  test("a bad answer leaves the song as it was heard", async () => {
    await connect({ checkSongs: true });
    ai.next(completion("No idea."));
    expect((await analyse()).response.status).toBe(204);
  });
});
