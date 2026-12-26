import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { type BrowserContext, expect, type Page, test as base } from "@playwright/test";
import { BASE_URL, DATA_DIR, ROOT } from "./environment.ts";

export { expect };

export function createInvite(): string {
  const { stdout, stderr, success } = Bun.spawnSync(["bun", "src/cli.ts", "invite"], {
    cwd: join(ROOT, "apps", "api"),
    env: { ...process.env, DATA_DIR },
  });
  if (!success) throw new Error(`No invite: ${stderr.toString()}`);
  return stdout.toString().trim();
}

export async function signUp(page: Page, invite = createInvite()): Promise<void> {
  await page.goto("/sign-up");
  await page.getByTestId("invite-code").fill(invite);
  await page.getByTestId("name").fill("Test Player");
  await page.getByTestId("email").fill(`${randomUUID()}@example.com`);
  await page.getByTestId("password").fill("correct-horse-battery");
  await page.getByTestId("sign-up-submit").click();
}

/** The first account on the server is the admin, and tests cannot know which of them that was. */
export async function makeAdmin(page: Page): Promise<void> {
  const session = await page.request.get("/api/auth/get-session");
  const { user } = (await session.json()) as { user: { id: string } };
  const db = new Database(join(DATA_DIR, "fretsight.db"));
  try {
    db.run("PRAGMA busy_timeout = 5000");
    db.run("UPDATE user SET role = 'admin' WHERE id = ?", [user.id]);
  } finally {
    db.close();
  }
}

/** A real, short WAV file: the worker checks content, not names. */
export function toneWav(seconds = 3, rate = 8_000): Buffer {
  const samples = seconds * rate;
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + samples * 2, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++)
    wav.writeInt16LE(Math.round(9_000 * Math.sin((2 * Math.PI * 220 * i) / rate)), 44 + i * 2);
  return wav;
}

export async function upload(
  page: Page,
  name = "Porch Light.wav",
  buffer = toneWav(),
): Promise<void> {
  await page.goto("/new");
  await page.getByTestId("promise").check();
  await page
    .locator("input[type=file]")
    .first()
    .setInputFiles({ name, mimeType: "audio/wav", buffer });
  await page.waitForURL(/\/songs\//);
}

/** The worker takes one song at a time, so on a slow computer a new one waits for the other tests'. */
export async function scoreReady(page: Page): Promise<void> {
  await expect(page.getByTestId("score-sheet").locator("svg").first()).toBeVisible({
    timeout: 45_000,
  });
}

interface WorkerFixtures {
  /** Cookies of one account per test process: the server allows only ten sign-ups a minute. */
  account: Awaited<ReturnType<BrowserContext["storageState"]>>;
}
interface TestFixtures {
  /** Signed in. */
  player: Page;
  /** Signed in, with a new, finished song open. */
  songPage: Page;
}

export const test = base.extend<TestFixtures, WorkerFixtures>({
  account: [
    async ({ browser }, use) => {
      const context = await browser.newContext({ baseURL: BASE_URL });
      const page = await context.newPage();
      await signUp(page);
      await expect(page.getByTestId("library-empty")).toBeVisible();
      await use(await context.storageState());
      await context.close();
    },
    { scope: "worker" },
  ],
  player: async ({ page, account }, use) => {
    const problems: string[] = [];
    page.on("pageerror", (error) => problems.push(error.message));
    await page.context().addCookies(account.cookies);
    await use(page);
    expect(problems).toEqual([]);
  },
  songPage: async ({ player }, use) => {
    await upload(player);
    await scoreReady(player);
    await use(player);
  },
});

/** Runs an action and waits until the server has stored the edit it causes. */
export async function saved(page: Page, action: () => Promise<void>): Promise<void> {
  const stored = page.waitForResponse(
    (response) => response.request().method() === "PATCH" && response.ok(),
  );
  await action();
  await stored;
}

export async function playedSeconds(page: Page): Promise<number> {
  const text = await page.getByTestId("time").first().innerText();
  const match = /(\d+):(\d{2})/.exec(text);
  if (!match) throw new Error(`No time in "${text}"`);
  return Number(match[1]) * 60 + Number(match[2]);
}
