import type { ApiError, ErrorCode } from "@fretsight/schema";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ZodError } from "zod";
import { errorFields, type Logger } from "./log.ts";

/** A failure whose message is written for the person using the app. */
export class HttpError extends Error {
  override name = "HttpError";
  constructor(
    readonly status: ContentfulStatusCode,
    readonly code: ErrorCode,
    message: string,
    /** The song's current revision, when the request named an older one. */
    readonly revision?: number,
  ) {
    super(message);
  }
}

/** Also the answer for things that exist but belong to someone else. */
export const notFound = (): HttpError => new HttpError(404, "not_found", "Not found.");

const CODE_BY_STATUS: Partial<Record<number, ErrorCode>> = {
  401: "unauthorized",
  403: "forbidden",
  404: "not_found",
  413: "too_large",
};

const body = (code: ErrorCode, message: string, revision?: number): ApiError => ({
  error: { code, message },
  ...(revision === undefined ? {} : { revision }),
});

export function invalidRequest(error: ZodError): HttpError {
  const issue = error.issues[0];
  const where = issue?.path.length ? `${issue.path.join(".")}: ` : "";
  return new HttpError(400, "invalid_request", `${where}${issue?.message ?? "Invalid request."}`);
}

export const createErrorHandler =
  (log: Logger) =>
  (error: Error, c: Context): Response => {
    if (error instanceof HttpError)
      return c.json(body(error.code, error.message, error.revision), error.status);
    if (error instanceof HTTPException) {
      const code = CODE_BY_STATUS[error.status] ?? "invalid_request";
      return c.json(body(code, "The request could not be read."), error.status);
    }
    log.error("request failed", errorFields(error));
    return c.json(body("internal", "Something went wrong on the server."), 500);
  };
