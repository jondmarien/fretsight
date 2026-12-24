import { join } from "node:path";
import { serveStatic } from "@hono/bun";
import { Hono } from "hono";
import { notFound } from "./errors.ts";

/** Vite puts a content hash in the names of these files, so they never change. */
const HASHED = /[\\/]assets[\\/]/;

/** The built single-page app. Paths that are not files get `index.html` and the client router. */
export function webRoutes(dist: string) {
  const index = Bun.file(join(dist, "index.html"));
  return new Hono()
    .use(
      serveStatic({
        root: dist,
        onFound: (path, c) =>
          c.header(
            "cache-control",
            HASHED.test(path) ? "public, max-age=31536000, immutable" : "no-cache",
          ),
      }),
    )
    .get("*", async (c) => {
      // A script from an older build must fail, not arrive as HTML.
      if (c.req.path.startsWith("/assets/") || !(await index.exists())) throw notFound();
      return c.body(index.stream(), 200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-cache",
      });
    });
}
