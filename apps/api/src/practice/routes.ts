import {
  LoopDraftSchema,
  LoopNameSchema,
  PracticeDaySchema,
  PracticeLogSchema,
  PracticeReportSchema,
  PracticeSchema,
  SavedLoopSchema,
} from "@fretsight/schema";
import { createRoute, z } from "@hono/zod-openapi";
import { createRouter, errors, IdParam, json, jsonBody, limitBody, noContent } from "../router.ts";
import type { PracticeService } from "./service.ts";

const middleware = limitBody(4096);
const LoopParams = IdParam.extend({ loopId: z.string().min(1).max(64) });
const loopResponse = json(SavedLoopSchema, "The loop.");

const getRoute = createRoute({
  method: "get",
  path: "/{id}/practice",
  request: { params: IdParam },
  responses: { 200: json(PracticeSchema, "Your loops, and where you stopped."), ...errors },
});
const reportRoute = createRoute({
  method: "post",
  path: "/{id}/practice",
  middleware,
  request: { params: IdParam, body: jsonBody(PracticeReportSchema) },
  responses: noContent,
});
const saveLoopRoute = createRoute({
  method: "post",
  path: "/{id}/practice/loops",
  middleware,
  request: { params: IdParam, body: jsonBody(LoopDraftSchema) },
  responses: { 201: loopResponse, ...errors },
});
const renameLoopRoute = createRoute({
  method: "patch",
  path: "/{id}/practice/loops/{loopId}",
  middleware,
  request: { params: LoopParams, body: jsonBody(LoopNameSchema) },
  responses: { 200: loopResponse, ...errors },
});
const deleteLoopRoute = createRoute({
  method: "delete",
  path: "/{id}/practice/loops/{loopId}",
  request: { params: LoopParams },
  responses: noContent,
});
const logRoute = createRoute({
  method: "get",
  path: "/",
  request: { query: z.object({ today: PracticeDaySchema }) },
  responses: { 200: json(PracticeLogSchema, "How long you played, and what."), ...errors },
});

export const songPracticeRoutes = (practice: PracticeService) =>
  createRouter()
    .openapi(getRoute, (c) => c.json(practice.get(c.var.user.id, c.req.valid("param").id), 200))
    .openapi(reportRoute, (c) => {
      practice.report(c.var.user.id, c.req.valid("param").id, c.req.valid("json"));
      return c.body(null, 204);
    })
    .openapi(saveLoopRoute, (c) =>
      c.json(practice.saveLoop(c.var.user.id, c.req.valid("param").id, c.req.valid("json")), 201),
    )
    .openapi(renameLoopRoute, (c) => {
      const { id, loopId } = c.req.valid("param");
      return c.json(practice.renameLoop(c.var.user.id, id, loopId, c.req.valid("json").name), 200);
    })
    .openapi(deleteLoopRoute, (c) => {
      const { id, loopId } = c.req.valid("param");
      practice.deleteLoop(c.var.user.id, id, loopId);
      return c.body(null, 204);
    });

export const practiceLogRoutes = (practice: PracticeService) =>
  createRouter().openapi(logRoute, (c) =>
    c.json(practice.log(c.var.user.id, c.req.valid("query").today), 200),
  );
