import {
  AstraSettingsSchema,
  AstraStatusSchema,
  CoachReplySchema,
  CoachRequestSchema,
  SaveAstraKeySchema,
  UserChangeSchema,
  UserViewSchema,
} from "@fretsight/schema";
import { createRoute, z } from "@hono/zod-openapi";
import { HttpError } from "../errors.ts";
import {
  allowSlowReply,
  createRouter,
  errors,
  IdParam,
  json,
  jsonBody,
  limitBody,
} from "../router.ts";
import type { RateLimiter } from "../security.ts";
import type { AstraAccounts } from "./accounts.ts";
import type { Coach } from "./coach/service.ts";

const SMALL_JSON = 16 * 1024;
/** Eight earlier turns and a message, all of them in the widest characters there are. */
const COACH_JSON = 256 * 1024;

const status = { 200: json(AstraStatusSchema, "Astra settings of this user."), ...errors };

const statusRoute = createRoute({ method: "get", path: "/", responses: status });
const settingsRoute = createRoute({
  method: "patch",
  path: "/",
  middleware: limitBody(SMALL_JSON),
  request: { body: jsonBody(AstraSettingsSchema) },
  responses: status,
});
const saveKeyRoute = createRoute({
  method: "put",
  path: "/key",
  middleware: limitBody(SMALL_JSON),
  request: { body: jsonBody(SaveAstraKeySchema) },
  responses: status,
});
const deleteKeyRoute = createRoute({ method: "delete", path: "/key", responses: status });

/** Expects the signed-in user in `c.var.user`, like all routes in this file. */
export const astraRoutes = (accounts: AstraAccounts, keyLimiter: RateLimiter) =>
  createRouter()
    .openapi(statusRoute, (c) => c.json(accounts.status(c.var.user.id), 200))
    .openapi(settingsRoute, (c) =>
      c.json(accounts.setCap(c.var.user.id, c.req.valid("json").capUsd), 200),
    )
    .openapi(saveKeyRoute, async (c) => {
      // Each attempt asks OpenAI, so without a limit this would be a way to try out stolen keys.
      keyLimiter.take(c.var.user.id);
      return c.json(await accounts.saveKey(c.var.user.id, c.req.valid("json").key), 200);
    })
    .openapi(deleteKeyRoute, (c) => c.json(accounts.deleteKey(c.var.user.id), 200));

const usersRoute = createRoute({
  method: "get",
  path: "/",
  responses: { 200: json(z.array(UserViewSchema), "Everyone with an account."), ...errors },
});
const userRoute = createRoute({
  method: "patch",
  path: "/{id}",
  middleware: limitBody(SMALL_JSON),
  request: { params: IdParam, body: jsonBody(UserChangeSchema) },
  responses: { 200: json(UserViewSchema, "The changed user."), ...errors },
});

/** Admin only. */
export function userRoutes(accounts: AstraAccounts) {
  const router = createRouter();
  router.use(async (c, next) => {
    if (c.var.user.role !== "admin")
      throw new HttpError(403, "forbidden", "Only the admin can manage people.");
    await next();
  });
  return router
    .openapi(usersRoute, (c) => c.json(accounts.users(), 200))
    .openapi(userRoute, (c) => {
      const { id } = c.req.valid("param");
      const change = c.req.valid("json");
      const changed =
        "keepAudio" in change
          ? accounts.setKeepAudio(id, change.keepAudio)
          : accounts.setShared(id, change.sharedAstra);
      return c.json(changed, 200);
    });
}

const coachRoute = createRoute({
  method: "post",
  path: "/{id}/coach",
  middleware: limitBody(COACH_JSON),
  request: { params: IdParam, body: jsonBody(CoachRequestSchema) },
  responses: { 200: json(CoachReplySchema, "What Astra says and proposes."), ...errors },
});

export const coachRoutes = (coach: Coach) =>
  createRouter().openapi(coachRoute, async (c) => {
    allowSlowReply(c);
    const { id } = c.req.valid("param");
    return c.json(await coach.ask(c.var.user.id, id, c.req.valid("json")), 200);
  });
