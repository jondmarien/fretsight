import { UserStorageSchema } from "@fretsight/schema";
import { createRoute, z } from "@hono/zod-openapi";
import { adminOnly, createRouter, errors, IdParam, json, noContent } from "../router.ts";
import type { AudioStorage } from "./storage.ts";

const listRoute = createRoute({
  method: "get",
  path: "/",
  responses: { 200: json(z.array(UserStorageSchema), "Whose audio takes how much."), ...errors },
});
const removeRoute = createRoute({
  method: "delete",
  path: "/{id}",
  request: { params: IdParam },
  responses: noContent,
});

export function storageRoutes(storage: AudioStorage) {
  const router = createRouter();
  router.use(adminOnly("Only the admin can manage storage."));
  return router
    .openapi(listRoute, async (c) => c.json(await storage.users(), 200))
    .openapi(removeRoute, async (c) => {
      await storage.remove(c.req.valid("param").id);
      return c.body(null, 204);
    });
}
