import type { Page } from "@playwright/test";
import { expect, scoreReady, test } from "../helpers.ts";

/** A little AI server on this computer, as Ollama would be one. */
function serveAi(answer: (question: string) => unknown) {
  const seen: { path: string; key: string | null }[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const { pathname } = new URL(request.url);
      seen.push({ path: pathname, key: request.headers.get("authorization") });
      if (pathname === "/v1/models") return Response.json({ data: [{ id: "small:4b" }] });
      if (pathname !== "/v1/chat/completions") return new Response("Not here", { status: 404 });
      const { model, messages } = (await request.json()) as {
        model: string;
        messages: { content: string }[];
      };
      if (model !== "small:4b")
        return Response.json({ error: { message: `model '${model}' not found` } }, { status: 404 });
      const content = JSON.stringify(answer(messages.at(-1)?.content ?? ""));
      return Response.json({ choices: [{ finish_reason: "stop", message: { content } }] });
    },
  });
  return { url: `http://127.0.0.1:${server.port}/v1`, seen, stop: () => server.stop(true) };
}

const openOwnAi = async (page: Page): Promise<void> => {
  await page.goto("/settings");
  await page.getByTestId("provider-endpoint").click();
};
/** The other tests in this process use the same account. */
const forget = (page: Page) =>
  page.request.delete("/api/astra/endpoint", { headers: { origin: new URL(page.url()).origin } });

test("an own AI is set up in Settings, and says what is wrong until it works", async ({
  player: page,
}) => {
  const ai = serveAi(() => ({ ok: true }));
  try {
    await openOwnAi(page);
    await page.getByTestId("own-ai-url").fill("localhost:11434/v1");
    await page.getByTestId("own-ai-test").click();
    await expect(page.getByText("Write the whole address")).toBeVisible();

    await page.getByTestId("own-ai-url").fill("http://127.0.0.1:1/v1");
    await page.getByTestId("own-ai-test").click();
    await expect(page.getByTestId("own-ai-problem")).toContainText("Nothing answers");

    await page.getByTestId("own-ai-url").fill(ai.url);
    await page.getByTestId("own-ai-key").fill("house-key");
    await page.getByTestId("own-ai-model").fill("another");
    await page.getByTestId("own-ai-test").click();
    await expect(page.getByTestId("own-ai-problem")).toContainText("does not have that model");
    await page.getByTestId("own-ai-found").click();
    await expect(page.getByTestId("own-ai-problem")).toHaveCount(0);
    await page.getByTestId("own-ai-test").click();
    await expect(page.getByTestId("own-ai-news")).toContainText("It works");
    // The key goes to the address it belongs to, and not to what Ollama has beside it.
    for (const { path, key } of ai.seen)
      expect(key, path).toBe(path.startsWith("/v1/") ? "Bearer house-key" : null);

    await expect(page.getByTestId("own-ai-songs")).not.toBeChecked();
    await page.getByTestId("own-ai-save").click();
    await expect(page.getByTestId("own-ai-state")).toContainText("your own AI: small:4b");
    await page.reload();
    await expect(page.getByTestId("own-ai-url")).toHaveValue(ai.url);
    await expect(page.getByTestId("own-ai-key")).toHaveValue("");
    await expect(page.getByTestId("own-ai")).toContainText("A key is saved for this address");
    await expect(page.locator("body")).not.toContainText("house-key");

    // Only the key goes, not what somebody has typed but not saved.
    await page.getByTestId("own-ai-model").fill("not saved");
    await page.getByTestId("own-ai-key-delete").click();
    await expect(page.getByTestId("own-ai-news")).toContainText("The key is deleted");
    await expect(page.getByTestId("own-ai-key-delete")).toHaveCount(0);
    await expect(page.getByTestId("own-ai-state")).toContainText("your own AI: small:4b");
    await page.getByTestId("own-ai-model").fill("small:4b");

    await page.getByTestId("own-ai-songs").check();
    await page.getByTestId("own-ai-save").click();
    await expect(page.getByTestId("own-ai-news")).toContainText("Saved");
    await expect(page.getByTestId("own-ai-songs")).toBeChecked();

    await page.getByTestId("own-ai-delete").click();
    await expect(page.getByTestId("own-ai-news")).toContainText("Plucky is off");
  } finally {
    await forget(page);
    await ai.stop();
  }
});

test("the coach answers through an own AI, and no money is mentioned", async ({
  songPage: page,
}) => {
  const songUrl = page.url();
  const ai = serveAi(() => ({
    onTopic: true,
    text: "Strum it once and let it ring.",
    summary: "One slow strum.",
    bars: [{ bar: 2, beats: ["0+16 down 3:0 2:0 1:0"] }],
    chords: [],
  }));
  try {
    await openOwnAi(page);
    await page.getByTestId("own-ai-url").fill(ai.url);
    await page.getByTestId("own-ai-model").fill("small:4b");
    await page.getByTestId("own-ai-save").click();
    await expect(page.getByTestId("own-ai-state")).toContainText("small:4b");

    await page.goto(songUrl);
    await scoreReady(page);
    if (!(await page.getByTestId("coach").isVisible()))
      await page.getByTestId("toggle-coach").click();
    await page.getByTestId("coach-input").fill("Make the second bar very easy");
    await page.getByTestId("coach-ask").click();
    await expect(page.getByTestId("coach-answer")).toHaveText("Strum it once and let it ring.");
    await expect(page.getByTestId("proposal-preview")).toBeVisible();
    await expect(page.getByTestId("coach-spent")).toContainText("small:4b answers");
    await expect(page.getByTestId("coach")).not.toContainText(/OpenAI|\$|cost/);
  } finally {
    await forget(page);
    await ai.stop();
  }
});
