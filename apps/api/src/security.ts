import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { getConnInfo } from "@hono/bun";
import type { Context, MiddlewareHandler } from "hono";
import { matchedRoutes } from "hono/route";
import { secureHeaders } from "hono/secure-headers";
import { HttpError } from "./errors.ts";
import type { Logger } from "./log.ts";

export const sha256 = (value: string): string => createHash("sha256").update(value).digest("hex");

/** 32 random bytes as 43 URL-safe characters. */
export const newToken = (): string => randomBytes(32).toString("base64url");

/** Rejects anything that cannot be one of our tokens before it reaches the database. */
export const isToken = (value: string | undefined): value is string =>
  value !== undefined && /^[A-Za-z0-9_-]{43}$/.test(value);

/** Compares digests, so neither the content nor the length of the secret shows in the timing. */
export const secretsMatch = (given: string, expected: string): boolean =>
  timingSafeEqual(Buffer.from(sha256(given)), Buffer.from(sha256(expected)));

export function securityHeaders(publicOrigin: string): MiddlewareHandler {
  return secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'self'"],
      // The YouTube player is a script on www.youtube.com that opens an iframe on the same host.
      scriptSrc: ["'self'", "https://www.youtube.com"],
      workerSrc: ["'self'"],
      frameSrc: ["https://www.youtube.com", "https://www.youtube-nocookie.com"],
      // alphaTab sets inline styles on the score.
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "blob:", "https://i.ytimg.com"],
      mediaSrc: ["'self'", "blob:"],
      fontSrc: ["'self'", "data:"],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'none'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
    },
    // Share links carry their token in the path, so other sites may only ever learn our origin. The
    // YouTube player refuses to start without a referrer, which rules out `no-referrer`.
    referrerPolicy: "strict-origin-when-cross-origin",
    xFrameOptions: "DENY",
    strictTransportSecurity: publicOrigin.startsWith("https:") ? "max-age=31536000" : false,
    permissionsPolicy: { microphone: ["self"], camera: [], geolocation: [], payment: [], usb: [] },
  });
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** Browsers always send `Origin` on writes, so a missing one is refused as well. */
export const requireSameOrigin =
  (publicOrigin: string): MiddlewareHandler =>
  async (c, next) => {
    if (!SAFE_METHODS.has(c.req.method) && c.req.header("origin") !== publicOrigin)
      throw new HttpError(403, "forbidden", "This request did not come from the Fretsight page.");
    await next();
  };

/** Middleware and catch-all routes match too. The longest pattern is the one that says something. */
const mostSpecificRoute = (c: Context): string =>
  matchedRoutes(c).reduce((best, { path }) => (path.length > best.length ? path : best), "");

/** Logs the route pattern, never the path or query: paths can contain share tokens. */
export const requestLog =
  (log: Logger): MiddlewareHandler =>
  async (c, next) => {
    const start = performance.now();
    await next();
    const status = c.res.status;
    // Open pages and idle workers ask all the time, so requests that went well are not news.
    log[status >= 500 ? "error" : status >= 400 ? "info" : "debug"]("request", {
      method: c.req.method,
      route: mostSpecificRoute(c),
      status,
      ms: Math.round(performance.now() - start),
    });
  };

/** Some proxies write `203.0.113.9:51234` or `[2001:db8::7]:51234`. */
const withoutPort = (entry: string): string =>
  /^\[([^\]]+)\](?::\d+)?$/.exec(entry)?.[1] ?? /^([\d.]+):\d+$/.exec(entry)?.[1] ?? entry;

/**
 * The address of the other end of the connection. `X-Forwarded-For` counts only behind a proxy we were
 * told about, and then only its last entry, which is the one that proxy added itself.
 */
export function clientAddress(c: Context, trustProxy: boolean): string {
  if (trustProxy) {
    const last = c.req.header("x-forwarded-for")?.split(",").at(-1)?.trim() ?? "";
    const forwarded = withoutPort(last);
    if (isIP(forwarded)) return forwarded;
  }
  return getConnInfo(c).remote.address ?? "unknown";
}

/** An IPv6 customer usually holds a whole /64, so that is what gets counted. */
const limitKey = (address: string): string =>
  address.includes(":") && !address.includes(".")
    ? address.split("::")[0]?.split(":").slice(0, 4).join(":") || address
    : address;

/** Fixed windows in memory. Enough for one process, and forgetting them on restart does no harm. */
export class RateLimiter {
  #windows = new Map<string, { count: number; resetsAt: number }>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number,
  ) {}

  take(key: string): void {
    const now = this.now();
    if (this.#windows.size >= 10_000) this.#dropExpired(now);
    const id = limitKey(key);
    const current = this.#windows.get(id);
    if (!current || current.resetsAt <= now) {
      this.#windows.set(id, { count: 1, resetsAt: now + this.windowMs });
      return;
    }
    current.count += 1;
    if (current.count > this.limit)
      throw new HttpError(429, "rate_limited", "Too many requests. Wait a minute and try again.");
  }

  #dropExpired(now: number): void {
    for (const [key, window] of this.#windows)
      if (window.resetsAt <= now) this.#windows.delete(key);
  }
}
