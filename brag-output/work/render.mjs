/* oxlint-disable -- one-off script for the launch video, not part of the app */
// node render.mjs still OUT.png t [t...]     |   node render.mjs video OUT.mkv [workers] [folder] [first frame] [end frame]
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { open, newSong, HERE } from "./app.mjs";
const FPS = 60,
  DUR = 45,
  N = FPS * DUR,
  DATA = JSON.parse(readFileSync(HERE + "data.json"));

/** Starts ffmpeg. `ended` fails when ffmpeg does, so that no half a video looks like a whole one. */
function ffmpeg(args, input = "ignore") {
  const child = spawn("ffmpeg", ["-v", "error", "-y", ...args], {
    stdio: [input, "inherit", "inherit"],
  });
  const ended = new Promise((ok, fail) => {
    child.on("error", fail);
    child.on("close", (code, signal) =>
      code === 0 ? ok() : fail(new Error(`ffmpeg failed (${signal ?? code}) for ${args.at(-1)}`)),
    );
  });
  ended.catch(() => {}); // it is waited for later
  child.stdin?.on("error", () => {}); // `ended` says why
  return { stdin: child.stdin, ended };
}

async function stage() {
  const { browser, context } = await open();
  const id = await newSong(context);
  const p = await context.newPage();
  p.on("pageerror", (e) => console.log("pageerror", e.message));
  p.on(
    "console",
    (m) =>
      m.type() === "error" &&
      !/AudioContext|Failed to load/.test(m.text()) &&
      console.log("console", m.text()),
  );
  await p.goto("/__brag/stage.html");
  await p.evaluate(
    async ([id, D]) => {
      await window.__stage.prepare(id, D);
      await document.fonts.load("650 100px Besley");
      await document.fonts.load("550 60px Besley");
      await document.fonts.load("650 60px Atkinson");
      await document.fonts.load("400 60px Atkinson");
      await document.fonts.ready;
    },
    [id, DATA],
  );
  const cdp = await context.newCDPSession(p);
  const shot = async () =>
    Buffer.from(
      (await cdp.send("Page.captureScreenshot", { format: "png", optimizeForSpeed: true })).data,
      "base64",
    );
  // Skipped frames still advance the app, so every frame is the same whoever draws it.
  const go = async (from, to) =>
    p.evaluate(
      async ([a, b, f]) => {
        for (let i = a; i <= b; i++) await window.__stage.seek(i / f, 1 / f);
      },
      [from, to, FPS],
    );
  return { browser, p, shot, go };
}

const [mode, out, ...rest] = process.argv.slice(2);
if (mode === "still") {
  const times = rest.map(Number).sort((a, b) => a - b),
    s = await stage();
  let at = 0;
  for (const t of times) {
    const f = Math.round(t * FPS);
    await s.go(at, f);
    at = f + 1;
    writeFileSync(out.replace(".png", `-${t.toFixed(2).padStart(5, "0")}.png`), await s.shot());
  }
  await s.browser.close();
} else {
  const W = Number(rest[0] ?? 4),
    dir = rest[1] ?? HERE + "frames",
    A = Number(rest[2] ?? 0),
    Z = Number(rest[3] ?? N);
  mkdirSync(dir, { recursive: true });
  const part = async (w) => {
    const a = A + Math.round(((Z - A) * w) / W),
      b = A + Math.round(((Z - A) * (w + 1)) / W),
      s = await stage();
    try {
      if (a) await s.go(0, a - 1);
      const encode = ["-c:v", "libx264", "-preset", "veryfast", "-qp", "0", "-pix_fmt", "yuv444p"];
      const ff = ffmpeg(
        [
          "-f",
          "image2pipe",
          "-c:v",
          "png",
          "-r",
          String(FPS),
          "-i",
          "-",
          ...encode,
          `${dir}/part${w}.mkv`,
        ],
        "pipe",
      );
      for (let f = a; f < b; f++) {
        await s.go(f, f);
        if (!ff.stdin.write(await s.shot()))
          await Promise.race([once(ff.stdin, "drain"), ff.ended]);
        if ((f - a) % 150 === 0) console.log(`worker ${w}: ${f - a}/${b - a}`);
      }
      ff.stdin.end();
      await ff.ended;
    } finally {
      await s.browser.close();
    }
  };
  // Songs are analysed one at a time, so start a little apart.
  await Promise.all(
    Array.from({ length: W }, async (_, w) => {
      await new Promise((r) => setTimeout(r, w * 2500));
      await part(w);
    }),
  );
  writeFileSync(
    `${dir}/list.txt`,
    Array.from({ length: W }, (_, w) => `file part${w}.mkv`).join("\n"),
  );
  await ffmpeg(["-f", "concat", "-i", `${dir}/list.txt`, "-c", "copy", out]).ended;
}
