import { expect, test } from "bun:test";
import { Hono } from "hono";
import { allowSlowReply } from "../src/router.ts";

test("a slow answer outlives the server's idle timeout, but only where that is allowed", async () => {
  // GET, because Bun 1.5.0 does not apply the timeout to a POST with a body, which is not documented.
  const app = new Hono()
    .get("/allowed", async (c) => {
      allowSlowReply(c);
      await Bun.sleep(9000);
      return c.text("done");
    })
    .get("/usual", async (c) => {
      await Bun.sleep(9000);
      return c.text("done");
    });
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 1, fetch: app.fetch });
  const get = (path: string): Promise<string> =>
    fetch(new URL(path, server.url)).then(
      (response) => response.text(),
      () => "closed",
    );
  try {
    expect(await Promise.all([get("/allowed"), get("/usual")])).toEqual(["done", "closed"]);
  } finally {
    await server.stop(true);
  }
}, 30_000);
