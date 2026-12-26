import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  CoachReplySchema,
  type CoachRequest,
  type Edit,
  OWN_AI_TOKENS,
  type SongAnalysis,
} from "@fretsight/schema";
import { applyEdits } from "@fretsight/score";
import { barText } from "../src/astra/coach/notation.ts";
import { ownAiRequest } from "../src/astra/coach/own-ai.ts";
import { roomLeft, tokensIn } from "../src/astra/endpoint/room.ts";
import { chatRequest } from "../src/astra/endpoint/text.ts";
import { planOwnAi } from "../src/astra/interpret/run.ts";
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

  test("the notes of our own example are sent back, because small models copy them", async () => {
    // Bar 3 is an E, which is a D shape above the capo. These are the notes of a G shape.
    const other = { bar: 3, beats: ["0+4 6:3p 1:3a", "4+4 3:0i", "8+4 4:0p 2:0m", "12+4 3:0i"] };
    const right = { bar: 3, beats: ["0+4 4:0p 1:2a", "4+4 3:2i", "8+8 4:0p 2:3m"] };
    ai.next(completion(coaching({ bars: [other] })), completion(coaching({ bars: [right] })));
    const reply = await parsed(await ask());
    expect(reply.proposal).not.toBeNull();
    expect(reply.text).toBe("Here you go.");
    expect(ai.sent[1]?.body.messages[1]?.content).toContain(
      "Bar 3: these are the notes of the example",
    );
    // With the chord changed as well, they are what was asked for.
    ai.next(completion(coaching({ bars: [other], chords: [{ bar: 3, start: 0, symbol: "A" }] })));
    expect((await parsed(await ask())).proposal?.edits).toHaveLength(2);
    expect(ai.sent).toHaveLength(3);
  });

  test.each([
    [
      "Play a D chord in bar 2 instead of the A",
      ["0+4 down 5:3 4:2 3:0 2:1 1:0", "4+4 down 5:3 4:2 3:0 2:1 1:0", "8+8 down 5:3 4:2 3:0"],
    ],
    [
      "Put an A minor pentatonic blues lick into bar 2",
      ["0+2 1:6", "2+2 1:3", "4+2 2:6", "6+2 2:3", "8+2 3:5", "10+2 3:3", "12+2 4:5", "14+2 4:3"],
    ],
  ])("%s: other notes are offered at once, with a remark", async (message, beats) => {
    ai.next(completion(coaching({ bars: [{ bar: 2, beats }] })));
    const reply = await parsed(await ask({ message }));
    expect(reply.proposal?.edits).toHaveLength(1);
    expect(reply.text).toBe(
      "Here you go.\n\nMost notes in bar 2 are outside its chord, A. Look closely before you keep this.",
    );
  });

  test("a new chord name over the old notes is called just that", async () => {
    const chords = [{ bar: 2, start: 0, symbol: "D" }];
    ai.next(completion(coaching({ bars: ownBars(demoSong(), 1), chords })));
    const reply = await parsed(await ask());
    expect(reply.proposal?.edits).toMatchObject([{ type: "setChord", symbol: "D" }]);
    expect(reply.text).toEndWith("Only the chord name would change. The notes stay as they are.");
    // Nobody spoke of notes here, so there is nothing to put right.
    ai.next(completion(coaching({ chords })));
    expect((await parsed(await ask())).text).toBe("Here you go.");
  });

  test("the open proposal, sent once more as something new, is called just that", async () => {
    ai.next(completion(coaching({ bars: [easyBar] })));
    const { proposal, text } = await parsed(await ask());
    const history: CoachRequest["history"] = [
      { role: "player", text: "Make this easier" },
      {
        role: "coach",
        text,
        proposal: { startBar: 1, endBar: 2, decision: "open", edits: proposal?.edits },
      },
    ];
    ai.next(completion(coaching({ text: "Even easier now.", bars: [easyBar] })));
    const again = await parsed(await ask({ message: "Even easier", history }));
    expect(again.text).toBe("Even easier now.\n\nThis is the same as the last proposal.");
    const easier = { bar: 2, beats: ["0+8 6:3p", "8+8 1:3a"] };
    ai.next(completion(coaching({ text: "Even easier now.", bars: [easier] })));
    expect((await parsed(await ask({ message: "Even easier", history }))).text).toBe(
      "Even easier now.",
    );
  });

  test("notes in a bar that was silent are mentioned", async () => {
    ai.next(completion(coaching({ bars: [{ bar: 1, beats: ["0+8 6:3p 1:3a"] }] })));
    const reply = await parsed(await ask({ range: { startBar: 0, endBar: 2 } }));
    expect(reply.text).toEndWith("Bar 1 was a rest and would get notes.");
  });

  test("a computer that swallows everything is found out before the question", async () => {
    ai.models = () => Promise.reject(new DOMException("x", "TimeoutError"));
    const response = await ask();
    expect(await errorCode(response)).toBe("endpoint_unreachable");
    expect(ai.sent).toEqual([]);
  });

  test("a claim to have changed something is put right when nothing changed", async () => {
    const bars = ownBars(demoSong(), 1);
    ai.next(completion(coaching({ text: "I made it easier.", bars })));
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

  test("a bar without its beats is no silence", async () => {
    ai.next(completion(coaching({ bars: [{ bar: 2 }] })));
    expect(await errorCode(await ask())).toBe("astra_failed");
    ai.next(completion(coaching({ bars: [{ bar: 2, beats: [] }] })));
    expect((await parsed(await ask())).proposal).not.toBeNull();
  });

  test("settings that change while we look for the server keep the song here", async () => {
    ai.models = async () => {
      await connect({ url: "http://other:1/v1" });
      return Response.json({ data: [] });
    };
    expect(await errorCode(await ask())).toBe("astra_unavailable");
    expect(ai.sent).toEqual([]);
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

  test("may write every chord name that the app knows", () => {
    const { request } = ownAiRequest(demoSong(), question());
    const pattern = /"symbol":\{"type":"string","pattern":"(.*?)"\}/.exec(
      JSON.stringify(request.format.schema),
    )?.[1];
    const symbol = new RegExp(JSON.parse(`"${pattern}"`) as string);
    for (const name of [
      "N.C.",
      "A",
      "Bb",
      "F#m7/C#",
      "B\u00f87",
      "C\u00b07",
      "C7(b9,#11)",
      "Dm7b5",
    ])
      expect(symbol.test(name)).toBe(true);
    for (const name of ["A@0", "H", "rest", "A B"]) expect(symbol.test(name)).toBe(false);
  });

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

  describe("fits the room we ask for", () => {
    const song = busySong(80);
    const bars = (count: number) =>
      ownBars(song, 0, count).map((bar) => ({ ...bar, beats: bar.beats.slice(1) }));
    const edits: Edit[] = [
      {
        type: "replaceBars",
        arrangement: "original",
        startBar: 0,
        bars:
          song.arrangements[0]?.bars.slice(8, 16).map((bar, index) => ({
            index,
            beats: bar.beats.map((beat) => ({
              ...beat,
              id: `new-${beat.id}`,
              notes: beat.notes.map((n) => ({ ...n, id: `new-${n.id}` })),
            })),
          })) ?? [],
      },
    ];
    const open: CoachRequest["history"] = [
      ...Array.from({ length: 6 }, () => ({
        role: "player" as const,
        text: "Und nun? ".repeat(300),
      })),
      { role: "player", text: "Easier" },
      {
        role: "coach",
        text: "Here is a simpler version. ".repeat(20),
        proposal: { startBar: 0, endBar: 8, decision: "open", edits },
      },
    ];
    const draft = applyEdits(song, edits);

    test.each<[string, Partial<CoachRequest>, SongAnalysis | null]>([
      ["the whole song", { range: null }, null],
      ["the whole song and an open proposal", { range: null, history: open }, draft],
      [
        "eight bars and an open proposal",
        { range: { startBar: 0, endBar: 8 }, history: open },
        draft,
      ],
      ["a long question in Japanese", { range: null, message: "この曲".repeat(333) }, null],
    ])("%s", (_, changes, proposal) => {
      const { request, shown } = ownAiRequest(song, question(changes), proposal);
      expect(roomLeft(chatRequest(request))).toBeGreaterThanOrEqual(0);
      // Enough is left to work with.
      expect(shown.end).toBeGreaterThanOrEqual(6);
      expect(request.maxOutputTokens).toBeGreaterThan(2700);
    });

    test("a very long song full of chords, with one bar selected", () => {
      const long = busySong(480);
      const chords = long.bars.flatMap(({ index }) =>
        ["F#m7b5", "B7b9#11", "Emaj7#11", "C#m7/G#"].map((symbol, i) => ({
          id: `c-${index}-${i}`,
          bar: index,
          tick: i * 960,
          durationTicks: 960,
          symbol,
          confidence: 1,
          shape: null,
          edited: false,
        })),
      );
      const { request, shown } = ownAiRequest(
        { ...long, chords },
        question({ range: { startBar: 200, endBar: 201 } }),
      );
      expect(roomLeft(chatRequest(request))).toBeGreaterThanOrEqual(0);
      expect(shown).toEqual({ start: 200, end: 201 });
      // What is played around the bar is still there.
      expect(request.messages[1]?.content).toContain("F#m7b5 B7b9#11 Emaj7#11 C#m7/G# | F#m7b5");
    });

    test("a correction gets the room that is left, and none is tried without any", async () => {
      const busy = await addSong(song);
      const askBusy = () =>
        owner.json("POST", `/api/songs/${busy}/coach`, question({ range: null }));
      const wrong = coaching({ bars: [...bars(7), { bar: 8, beats: ["0+99 6:3p"] }] });
      ai.next(completion(wrong), completion(coaching({ bars: [easyBar] })));
      expect((await parsed(await askBusy())).proposal).not.toBeNull();
      const second = ai.sent[1]?.body;
      const [system, user] = second?.messages.map(({ content }) => content) ?? [];
      expect(tokensIn(`${system}${user}`) + (second?.max_tokens ?? 0)).toBeLessThan(OWN_AI_TOKENS);

      ai.next(completion({ ...wrong, text: "so ".repeat(2900) }));
      expect((await parsed(await askBusy())).proposal).toBeNull();
      expect(ai.sent).toHaveLength(3);
    });
  });
});

// The most that the tokenizers of qwen3.5:4b, granite4.2:3b and gemma4:e2b really made of the same text.
test.each([
  [61, "1 (16) [A@0] 0+2 down 5:0 4:2 3:2 2:2 1:0 | 2+2 up 5:0 4:2 3:2 2:2 1:0"],
  [
    97,
    "12 (16) [F#m@0 D@8] 0+2 6:0p 1:0a | 2+2 3:0i | 4+1 4:2p/hammer | 5+1 2:0m | 6.5+1.5 3:0i | 8+1 6:0p | 9+1 1:12a",
  ],
  [28, '"Verse" bars 2-9: A | E | F#m | D | A | E | F#m | D'],
  [
    32,
    "Can you make this part easier for a beginner, and tell me which fingers to use and how fast I should start practising it with a metronome?",
  ],
  [
    50,
    "Czy możesz uprościć ten fragment dla początkującego i powiedzieć mi, których palców używać oraz jak szybko powinienem zacząć ćwiczyć?",
  ],
  [
    55,
    "この部分を初心者向けに簡単にして、どの指を使うか、どのくらいの速さで練習を始めればいいか教えてください。",
  ],
])("%d tokens are not counted much too low", (tokens, text) => {
  expect(tokensIn(text)).toBeGreaterThan(tokens * 0.9);
  expect(tokensIn(text)).toBeLessThan(tokens * 1.5);
});

/** Eight picked notes in every bar and no two bars alike, so nothing is left out as a repeat. */
function busySong(count: number): SongAnalysis {
  const song = demoSong();
  const [, bar] = song.bars;
  const beat = song.arrangements[0]?.bars[1]?.beats[0];
  const note = beat?.notes[0];
  const [chord] = song.chords;
  const [section] = song.sections;
  if (!bar || !beat || !note || !chord || !section) throw new Error("The demo song has changed");
  const at = (string: number, fret: number, id: string) => ({
    ...note,
    id,
    string,
    fret,
    midi: (song.tuning.strings[string - 1] ?? 0) + song.capo + fret,
    technique: null,
  });
  const barMs = bar.endMs - bar.startMs;
  const indexes = Array.from({ length: count }, (_, index) => index);
  return {
    ...song,
    durationMs: count * barMs,
    bars: indexes.map((index) => ({
      ...bar,
      index,
      startMs: index * barMs,
      endMs: (index + 1) * barMs,
    })),
    chords: indexes.map((index) => ({ ...chord, id: `c${index}`, bar: index, tick: 0 })),
    sections: [{ ...section, startBar: 0, endBar: count }],
    arrangements: song.arrangements.map((item) => ({
      ...item,
      bars: indexes.map((index) => ({
        index,
        beats: Array.from({ length: 8 }, (_, b) => ({
          ...beat,
          id: `${item.id}-${index}-${b}`,
          tick: b * 480,
          durationTicks: 480,
          strum: null,
          notes: [
            at(6 - (b % 3), (index + b) % 4, `${item.id}-${index}-${b}-0`),
            at(1 + (b % 3), Math.floor(index / 4) % 4, `${item.id}-${index}-${b}-1`),
          ],
        })),
      })),
    })),
  };
}

async function addSong(song: SongAnalysis): Promise<string> {
  const { id: songId } = await owner.upload();
  const lease = await harness.worker.lease(["analyze"]);
  await harness.worker.track(lease, "original", "0123456789");
  await harness.worker.track(lease, "guitar", "guitar");
  expect((await harness.worker.complete(lease, song)).status).toBe(204);
  return songId;
}

/** Bars of the song as the coach would write them when it changes nothing. */
function ownBars(song: SongAnalysis, first: number, count = 1) {
  return (song.arrangements[0]?.bars ?? [])
    .slice(first, first + count)
    .map((bar) => ({ bar: bar.index + 1, beats: barText(bar).split(" | ") }));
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

  test("a busy song is asked about in parts that fit", async () => {
    await connect({ checkSongs: true });
    // Four notes on every beat for two minutes, and none of them sure.
    const beats = 240;
    const notes = Array.from({ length: beats * 3 }, (_, i) =>
      note(Math.floor(i / 3) * 500, 40 + ((i * 7) % 30), 0.4),
    );
    ai.next(...Array.from({ length: 6 }, () => () => completion("No idea.")));
    const plan = planOwnAi(evidence({ beats, notes }), null);
    expect(plan.passages.length).toBeGreaterThan(1);
    for (const { request } of plan.passages)
      expect(roomLeft(chatRequest(request))).toBeGreaterThanOrEqual(0);
    // A short one stays in one piece.
    expect(planOwnAi(measured, null).passages).toHaveLength(1);
  });

  test("a bad answer leaves the song as it was heard", async () => {
    await connect({ checkSongs: true });
    ai.next(completion("No idea."));
    expect((await analyse()).response.status).toBe(204);
  });
});
