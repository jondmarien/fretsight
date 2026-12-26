import { join } from "node:path";
import { serveStatic } from "@hono/bun";
import { Hono } from "hono";
import { notFound } from "./errors.ts";

/** Where Vite puts files with a content hash in their name. They never change. */
const HASHED = "/assets/";

/** The built single-page app. Paths that are not files get `index.html` and the client router. */
export function webRoutes(dist: string) {
  const index = Bun.file(join(dist, "index.html"));
  return new Hono()
    .use(
      serveStatic({
        root: dist,
        // The build writes these next to the originals.
        precompressed: true,
        onFound: (_, c) => {
          // Hono says so only for a compressed file. A cache between us and the browser has to know it
          // about the plain one as well.
          c.header("vary", "Accept-Encoding");
          c.header(
            "cache-control",
            c.req.path.startsWith(HASHED) ? "public, max-age=31536000, immutable" : "no-cache",
          );
        },
      }),
    )
    .get("*", async (c) => {
      // A script from an older build must fail, not arrive as HTML.
      if (c.req.path.startsWith(HASHED) || !(await index.exists())) throw notFound();
      return c.body(index.stream(), 200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-cache",
      });
    });
}
