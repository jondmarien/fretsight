/**
 * Takes one song through a running server: `bun scripts/smoke.ts <url> <invite>`. Used by CI on the
 * Docker images, and handy after an update.
 */
import { randomUUID } from "node:crypto";
import { say } from "./lib.ts";

const [base, invite] = process.argv.slice(2);
if (!base || !invite) {
  say("Usage: bun scripts/smoke.ts <url> <invite code>");
  process.exit(2);
}
const origin = new URL(base).origin;
let cookie = "";

async function call(path: string, init: RequestInit = {}, ok = [200, 201]): Promise<Response> {
  const response = await fetch(new URL(path, origin), {
    ...init,
    headers: { origin, cookie, ...(init.headers as Record<string, string> | undefined) },
    signal: AbortSignal.timeout(20_000),
  });
  if (!ok.includes(response.status))
    throw new Error(`${path}: ${response.status} ${(await response.text()).slice(0, 300)}`);
  return response;
}

const signUp = await call("/api/auth/sign-up/email", {
  method: "POST",
  headers: { "content-type": "application/json", "x-invite-code": invite },
  body: JSON.stringify({
    name: "Smoke test",
    email: `${randomUUID()}@example.com`,
    password: randomUUID(),
  }),
});
cookie = signUp.headers
  .getSetCookie()
  .map((value) => value.split(";")[0])
  .join("; ");
say("Signed up.");

/** One second of a quiet 220 Hz tone as 8 kHz mono WAV. */
function tone(): Uint8Array<ArrayBuffer> {
  const rate = 8_000;
  const view = new DataView(new ArrayBuffer(44 + rate * 2));
  const text = (at: number, value: string): void =>
    [...value].forEach((char, i) => view.setUint8(at + i, char.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + rate * 2, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, rate * 2, true);
  for (let i = 0; i < rate; i++)
    view.setInt16(44 + i * 2, 8_000 * Math.sin((2 * Math.PI * 220 * i) / rate), true);
  return new Uint8Array(view.buffer);
}

interface Song {
  id: string;
  status: string;
  error: { code: string; message: string } | null;
  tracks: { kind: string; url: string }[];
}
const created =
  (await // The tone below is our own, so we can give the promise that every upload needs.
  (
    await call("/api/songs/upload?title=Smoke%20test&source=upload&promise=1", {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: tone(),
    })
  ).json()) as Song;
say("Uploaded.");

const deadline = Date.now() + 10 * 60_000;
for (;;) {
  const song = (await (await call(`/api/songs/${created.id}`)).json()) as Song;
  if (song.status === "ready") {
    const track = song.tracks.find((t) => t.kind === "original");
    if (!track) throw new Error("The song has no original track.");
    await call(track.url, { headers: { range: "bytes=0-99" } }, [206]);
    await call(`/api/songs/${song.id}`, { method: "DELETE" }, [200, 204]);
    say("Analyzed, played and deleted. All good.");
    break;
  }
  if (song.status === "failed" || song.status === "needs_audio")
    throw new Error(`Analysis ended as ${song.status}: ${JSON.stringify(song.error)}`);
  if (Date.now() > deadline) throw new Error("Analysis took more than 10 minutes.");
  await Bun.sleep(1_000);
}
