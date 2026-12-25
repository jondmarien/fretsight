import { OpenAPIHono, z } from "@hono/zod-openapi";
import { ApiErrorSchema } from "@fretsight/schema";
import { getBunServer } from "@hono/bun";
import type { Context, MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { SessionUser } from "./auth.ts";
import { HttpError, invalidRequest } from "./errors.ts";

export interface AppEnv {
  Variables: { user: SessionUser };
}

/** Turns validation failures into our error shape. */
export const createRouter = () =>
  new OpenAPIHono<AppEnv>({
    defaultHook: (result) => {
      if (!result.success) throw invalidRequest(result.error);
    },
  });

export const json = <T extends z.ZodType>(schema: T, description: string) => ({
  description,
  content: { "application/json": { schema } },
});

/**
 * JSON can spell half of a surrogate pair, which is not valid Unicode. JavaScript lets it through, but
 * the worker's parser refuses the whole lease it appears in.
 */
const isWellFormed = (value: unknown): boolean =>
  typeof value === "string"
    ? value.isWellFormed()
    : typeof value !== "object" || value === null || Object.values(value).every(isWellFormed);

export const jsonBody = <T extends z.ZodType>(schema: T) => ({
  required: true,
  content: {
    "application/json": { schema: schema.refine(isWellFormed, "The text is not valid Unicode.") },
  },
});

export const errors = { default: json(ApiErrorSchema, "The request failed.") };
export const noContent = { 204: { description: "Done." }, ...errors };

export const IdParam = z.object({ id: z.string().min(1).max(64) });

export const adminOnly =
  (message: string): MiddlewareHandler<AppEnv> =>
  async (c, next) => {
    if (c.var.user.role !== "admin") throw new HttpError(403, "forbidden", message);
    await next();
  };

export const limitBody = (maxSize: number): MiddlewareHandler<AppEnv> =>
  bodyLimit({
    maxSize,
    onError: () => {
      throw new HttpError(413, "too_large", "The request is too large.");
    },
  });

/** `Content-Length` as a number, or null when it is missing or not one. */
export function declaredLength(c: Context): number | null {
  const header = c.req.header("content-length");
  return header && /^\d{1,15}$/.test(header) ? Number(header) : null;
}

/** Longer than any request that waits for Astra can take. */
const SLOW_REPLY_S = 240;

/** Bun closes a connection on which nothing moves for a while, and Astra thinks in silence. */
export function allowSlowReply(c: Context): void {
  const env: unknown = c.env;
  // Tests call the app without a server.
  if (env) getBunServer<Bun.Server<unknown>>(c)?.timeout(c.req.raw, SLOW_REPLY_S);
}
