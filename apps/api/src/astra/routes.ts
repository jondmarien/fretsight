import {
  AstraProviderSchema,
  AstraSettingsSchema,
  AstraStatusSchema,
  CoachReplySchema,
  CoachRequestSchema,
  EndpointTestSchema,
  SaveAstraKeySchema,
  SaveEndpointSchema,
  TestEndpointSchema,
  UserChangeSchema,
  UserViewSchema,
} from "@fretsight/schema";
import { createRoute, z } from "@hono/zod-openapi";
import {
  adminOnly,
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
/** Eight earlier turns and a message in the widest characters there are, and the bars of one proposal. */
const COACH_JSON = 1024 * 1024;

const status = { 200: json(AstraStatusSchema, "Plucky settings of this user."), ...errors };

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
const saveEndpointRoute = createRoute({
  method: "put",
  path: "/endpoint",
  middleware: limitBody(SMALL_JSON),
  request: { body: jsonBody(SaveEndpointSchema) },
  responses: status,
});
const deleteEndpointRoute = createRoute({
  method: "delete",
  path: "/endpoint",
  responses: status,
});
const deleteEndpointKeyRoute = createRoute({
  method: "delete",
  path: "/endpoint/key",
  responses: status,
});
const testEndpointRoute = createRoute({
  method: "post",
  path: "/endpoint/test",
  middleware: limitBody(SMALL_JSON),
  request: { body: jsonBody(TestEndpointSchema) },
  responses: { 200: json(EndpointTestSchema, "What came of it."), ...errors },
});
const providerRoute = createRoute({
  method: "put",
  path: "/provider",
  middleware: limitBody(SMALL_JSON),
  request: { body: jsonBody(AstraProviderSchema) },
  responses: status,
});

/** Expects the signed-in user in `c.var.user`, like all routes in this file. */
export const astraRoutes = (
  accounts: AstraAccounts,
  keyLimiter: RateLimiter,
  testLimiter: RateLimiter,
) =>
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
    .openapi(deleteKeyRoute, (c) => c.json(accounts.deleteKey(c.var.user.id), 200))
    .openapi(saveEndpointRoute, (c) =>
      c.json(accounts.saveEndpoint(c.var.user.id, c.req.valid("json")), 200),
    )
    .openapi(deleteEndpointRoute, (c) => c.json(accounts.deleteEndpoint(c.var.user.id), 200))
    .openapi(deleteEndpointKeyRoute, (c) => c.json(accounts.deleteEndpointKey(c.var.user.id), 200))
    .openapi(testEndpointRoute, async (c) => {
      testLimiter.take(c.var.user.id);
      allowSlowReply(c);
      const { user } = c.var;
      return c.json(
        await accounts.testEndpoint(user.id, c.req.valid("json"), c.req.raw.signal),
        200,
      );
    })
    .openapi(providerRoute, (c) =>
      c.json(accounts.setProvider(c.var.user.id, c.req.valid("json").provider), 200),
    );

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
  router.use(adminOnly("Only the admin can manage people."));
  return router
    .openapi(usersRoute, (c) => c.json(accounts.users(), 200))
    .openapi(userRoute, (c) => {
      const { id } = c.req.valid("param");
      return c.json(accounts.setKeepAudio(id, c.req.valid("json").keepAudio), 200);
    });
}

const coachRoute = createRoute({
  method: "post",
  path: "/{id}/coach",
  middleware: limitBody(COACH_JSON),
  request: { params: IdParam, body: jsonBody(CoachRequestSchema) },
  responses: { 200: json(CoachReplySchema, "What Plucky says and proposes."), ...errors },
});

export const coachRoutes = (coach: Coach) =>
  createRouter().openapi(coachRoute, async (c) => {
    allowSlowReply(c);
    const { id } = c.req.valid("param");
    return c.json(await coach.ask(c.var.user.id, id, c.req.valid("json"), c.req.raw.signal), 200);
  });
