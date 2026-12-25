/* oxlint-disable -- one-off script for the launch video, not part of the app */
// Opens the running app (scratch server, fixture mode) for filming.
import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const { chromium } = createRequire("/opt/node22/lib/node_modules/")("playwright");
export const BASE = "http://localhost:8799";
export const HERE = fileURLToPath(new URL(".", import.meta.url));
const STATE = process.env.BRAG_STATE; // signed-in cookies, kept outside the repo

const wav = () => {
  // 3 s of a quiet tone: the server checks the content
  const rate = 8000,
    n = rate * 3,
    b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + n * 2, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++)
    b.writeInt16LE(Math.round(9000 * Math.sin((2 * Math.PI * 220 * i) / rate)), 44 + i * 2);
  return b;
};

export async function open(viewport = { width: 1920, height: 1080 }, deviceScaleFactor = 1) {
  const browser = await chromium.launch({
    args: [
      "--autoplay-policy=no-user-gesture-required",
      "--font-render-hinting=none",
      "--disable-lcd-text",
    ],
  });
  const context = await browser.newContext({
    baseURL: BASE,
    viewport,
    deviceScaleFactor,
    colorScheme: "light",
    ...(existsSync(STATE) ? { storageState: STATE } : {}),
  });
  if (!existsSync(STATE)) {
    const p = await context.newPage();
    await p.goto("/sign-up");
    await p.getByTestId("invite-code").fill(process.env.BRAG_INVITE);
    await p.getByTestId("name").fill("Demo Player");
    await p.getByTestId("email").fill("demo@example.com");
    await p.getByTestId("password").fill("correct-horse-battery");
    await p.getByTestId("sign-up-submit").click();
    await p.getByTestId("library-empty").waitFor();
    await context.storageState({ path: STATE });
    await p.close();
  }
  await context.addInitScript({ path: HERE + "shim.js" });
  // The app forbids being framed, which is right everywhere but here.
  await context.route(
    (u) => u.origin === BASE,
    async (route) => {
      const u = new URL(route.request().url());
      if (u.pathname.startsWith("/__brag/")) {
        const f = HERE + u.pathname.slice(8);
        return route.fulfill({
          body: readFileSync(f),
          contentType: f.endsWith("html")
            ? "text/html"
            : f.endsWith("js")
              ? "text/javascript"
              : f.endsWith("json")
                ? "application/json"
                : "image/svg+xml",
        });
      }
      if (route.request().resourceType() !== "document") return route.continue();
      const r = await route.fetch();
      const h = { ...r.headers() };
      delete h["content-security-policy"];
      delete h["x-frame-options"];
      return route.fulfill({ response: r, headers: h });
    },
  );
  return { browser, context };
}

export async function newSong(context) {
  const post = await context.request.post(
    `${BASE}/api/songs/upload?title=Porch%20Light&source=upload`,
    { data: wav(), headers: { origin: BASE, "content-type": "audio/wav" } },
  );
  if (!post.ok()) throw new Error("upload " + post.status() + (await post.text()));
  const { id } = await post.json();
  for (let i = 0; i < 100; i++) {
    const d = await (await context.request.get(`${BASE}/api/songs/${id}`)).json();
    if (d.status === "ready" && !d.job) return id;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error("song never finished");
}
