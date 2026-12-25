import { afterEach, beforeEach, expect, test } from "bun:test";
import type { Lease } from "@fretsight/schema";
import { planInterpretation } from "../src/astra/interpret/run.ts";
import { audioTokens, clipOf, maxRecordingBytes } from "../src/astra/interpret/recording.ts";
import { maxInputTokens } from "../src/astra/session.ts";
import { evidence, note, reply } from "./astra-samples.ts";
import { answer, FakeOpenAi, type SentRequest } from "./fake-openai.ts";
import { createHarness, type Harness, type Client } from "./harness.ts";

// The recording on its way from the worker to Astra.

const BYTES_PER_MS = 32;
/** Every millisecond is filled with its own number, so a piece tells where it was cut. */
const sound = (ms: number): Uint8Array => {
  const samples = new Uint16Array((ms * BYTES_PER_MS) / 2);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.floor(i / 16);
  return new Uint8Array(samples.buffer);
};
const range = (bytes: Uint8Array): [number, number] => [
  (bytes[0] ?? 0) + (bytes[1] ?? 0) * 256,
  (bytes.at(-2) ?? 0) + (bytes.at(-1) ?? 0) * 256,
];
/** 16 beats from 6 seconds on, half a second apart. */
const late = {
  ...evidence({ beats: 16 }),
  beatsMs: Array.from({ length: 16 }, (_, i) => 6000 + i * 500),
};
const whole = { start: 0, end: 16, contextStart: 0, contextEnd: 16 };

test("a clip starts a little before the first beat and ends a little after the last", () => {
  const clip = clipOf(sound(40_000), late, whole);
  expect(range(clip?.samples ?? new Uint8Array())).toEqual([1000, 18_499]);
  expect(clip?.beatTimes).toStartWith("0:5.00 1:5.50 ");
  expect(clip?.beatTimes).toEndWith(" 15:12.50");
});

test("a clip from the middle of a song holds its own bars only", () => {
  const passage = { start: 6, end: 8, contextStart: 4, contextEnd: 10 };
  const clip = clipOf(sound(40_000), late, passage);
  expect(range(clip?.samples ?? new Uint8Array())).toEqual([8000, 10_999]);
  expect(clip?.beatTimes).toBe("4:0.00 5:0.50 6:1.00 7:1.50 8:2.00 9:2.50");
});

test("the end of a recording ends the clip, half a sample is dropped", () => {
  const clip = clipOf(sound(14_000).subarray(0, 14_000 * BYTES_PER_MS - 1), late, whole);
  expect(clip?.samples.byteLength).toBe(13_000 * BYTES_PER_MS - 2);
});

test("a recording that stops before the last beat is not used", () => {
  expect(clipOf(sound(13_000), late, whole)).toBeNull();
  expect(clipOf(new Uint8Array(), late, whole)).toBeNull();
});

test("a long song is sent in pieces, each with the sound of its own bars", () => {
  const song = evidence({ beats: 600, notes: [note(0, 45, 0.9)] });
  const { passages } = planInterpretation(song, null, sound(300_000).fill(1));
  expect(passages.length).toBeGreaterThan(1);
  for (const { passage, request } of passages) {
    const [rules, message] = request.messages;
    expect(rules?.content).toContain("THE RECORDING");
    expect(message?.content).toStartWith(`BEAT TIMES\n${passage.contextStart}:0.00 `);
    const beats = passage.contextEnd - passage.contextStart;
    expect(message?.audio?.byteLength).toBe(beats * 500 * BYTES_PER_MS);
  }
});

test("without a recording the request is what it always was", () => {
  const [plan] = planInterpretation(evidence({ beats: 8 }), null).passages;
  expect(plan?.request.messages[0]?.content).not.toContain("THE RECORDING");
  expect(plan?.request.messages[1]?.content).toStartWith("<song>");
  expect(plan?.request.messages[1]).not.toHaveProperty("audio");
});

test("money is set aside for the sound, more than the 1,240 tokens a minute that were measured", () => {
  const minute = sound(60_000);
  expect(audioTokens(minute)).toBe(1500);
  const song = evidence({ beats: 8 });
  const cost = (audio: Uint8Array | null) =>
    planInterpretation(song, null, audio).passages.map((item) => maxInputTokens(item.request))[0] ??
    0;
  const { passages } = planInterpretation(song, null, sound(4000));
  const words = Buffer.byteLength(passages[0]?.request.messages[0]?.content ?? "");
  expect(cost(sound(4000))).toBeGreaterThan(cost(null) + 100);
  expect(cost(sound(4000))).toBeLessThan(words + 3000);
});

test("no more than 20 minutes fit through the door", () => {
  expect(maxRecordingBytes(60_000)).toBe(60_000 * BYTES_PER_MS);
  expect(maxRecordingBytes(180 * 60_000)).toBe(20 * 60_000 * BYTES_PER_MS);
});

let harness: Harness;
let owner: Client;
let openai: FakeOpenAi;
const sample = evidence({ beats: 8, notes: [note(0, 45, 0.9)] });

beforeEach(async () => {
  openai = new FakeOpenAi();
  harness = await createHarness({
    config: { openaiApiKey: "sk-server" },
    deps: { openAiFetcher: openai.fetch },
  });
  owner = await harness.client("owner@example.com");
});
afterEach(() => harness[Symbol.asyncDispose]());

const start = async (): Promise<Lease> => {
  await owner.upload("My song");
  return harness.worker.lease(["analyze"]);
};
/** The way httpx writes a form: the evidence has a type but no file name. */
const form = (recording: Uint8Array, measured: string = JSON.stringify(sample)): Blob =>
  new Blob(
    [
      '--edge\r\nContent-Disposition: form-data; name="evidence"\r\nContent-Type: application/json\r\n\r\n',
      measured,
      '\r\n--edge\r\nContent-Disposition: form-data; name="recording"; filename="recording"\r\nContent-Type: application/octet-stream\r\n\r\n',
      recording,
      "\r\n--edge--\r\n",
    ],
    { type: "multipart/form-data; boundary=edge" },
  );
const send = (lease: Lease, body: Blob) => harness.worker.job(lease, "POST", "interpret", body);
const contentOf = (request: SentRequest | undefined): unknown => request?.body.input[1]?.content;

test("Astra hears the recording before it reads the notes", async () => {
  const lease = await start();
  expect(lease.wantsRecording).toBe(true);
  openai.next(answer(reply()));
  const recording = sound(4000);
  expect((await send(lease, form(recording))).status).toBe(200);
  const [heard, read] = contentOf(openai.sent[0]) as [object, { type: string; text: string }];
  expect(heard).toEqual({
    type: "input_audio",
    audio_url: `data:audio/pcm;base64,${Buffer.from(recording).toString("base64")}`,
    format: { type: "audio/pcm", sample_rate: 16_000 },
  });
  expect(read.type).toBe("input_text");
  expect(read.text).toMatch(/^BEAT TIMES\n0:0\.00 1:0\.50 .*\n<song>\n/);
});

test("with ASTRA_SEND_AUDIO=false no worker is asked for it, and none can send it on", async () => {
  harness.config.astraSendAudio = false;
  const lease = await start();
  expect(await (await owner.send("GET", "/api/astra")).json()).toMatchObject({ sendsAudio: false });
  expect(lease).not.toHaveProperty("wantsRecording");
  openai.next(answer(reply()));
  expect((await send(lease, form(sound(4000)))).status).toBe(200);
  expect(contentOf(openai.sent[0])).toStartWith("<song>");
});

test("a worker that does not know about recordings gets the lease it always got", async () => {
  harness.worker.features = null;
  expect(await start()).not.toHaveProperty("wantsRecording");
});

test("nobody uploads the sound of a song that no key can pay for", async () => {
  const guest = await harness.client("guest@example.com");
  await guest.upload("My song");
  expect(await harness.worker.lease(["analyze"])).not.toHaveProperty("wantsRecording");

  await guest.json("PUT", "/api/astra/key", { key: `sk-${"a".repeat(40)}` });
  await guest.upload("Another song");
  expect((await harness.worker.lease(["analyze"])).wantsRecording).toBe(true);
});

test.each<[string, () => Blob]>([
  ["measurements that are not JSON", () => form(sound(4000), "{")],
  ["measurements that break the rules", () => form(sound(4000), '{"durationMs":1}')],
  ["no form at all", () => new Blob(["x"], { type: "multipart/form-data; boundary=edge" })],
  [
    "the recording missing",
    () =>
      new Blob(
        ['--edge\r\nContent-Disposition: form-data; name="evidence"\r\n\r\n{}\r\n--edge--\r\n'],
        { type: "multipart/form-data; boundary=edge" },
      ),
  ],
])("a form with %s is refused before any money is spent", async (_, body) => {
  expect((await send(await start(), body())).status).toBe(400);
  expect(openai.sent).toEqual([]);
});

test("the recording does not reach the log", async () => {
  openai.next(answer(reply()));
  await send(await start(), form(sound(4000)));
  const log = harness.logs.join("\n");
  expect(log).toContain("astra call");
  expect(log).not.toContain(Buffer.from(sound(4000)).toString("base64").slice(100, 140));
});
