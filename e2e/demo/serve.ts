/** Serves the built demo the way Vercel does: files first, then the rewrites, with the headers. */
import { join } from "node:path";

interface Config {
  outputDirectory: string;
  rewrites: { source: string; destination: string }[];
  headers: { source: string; headers: { key: string; value: string }[] }[];
}

const config = (await Bun.file(join(import.meta.dir, "../../vercel.json")).json()) as Config;
const DIST = join(import.meta.dir, "../..", config.outputDirectory);
const matches = (source: string, path: string): boolean => new RegExp(`^${source}$`).test(path);

Bun.serve({
  port: Number(process.env.DEMO_PORT ?? 8798),
  async fetch(request) {
    const path = new URL(request.url).pathname;
    const headers = new Headers(
      config.headers
        .filter(({ source }) => matches(source, path))
        .flatMap((rule) => rule.headers.map(({ key, value }): [string, string] => [key, value])),
    );
    const file = Bun.file(join(DIST, path));
    if (path !== "/" && (await file.exists())) return new Response(file, { headers });
    const rewrite = config.rewrites.find(({ source }) => matches(source, path));
    if (!rewrite) return new Response("Not found", { status: 404, headers });
    return new Response(Bun.file(join(DIST, rewrite.destination)), { headers });
  },
});
