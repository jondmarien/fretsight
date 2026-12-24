/** Writes the worker-facing JSON Schema that the Python models are generated from. */
import { z } from "zod";
import {
  CompleteSchema,
  FailSchema,
  InterpretationSchema,
  InterpretRequestSchema,
  LeaseRequestSchema,
  LeaseSchema,
  ProgressSchema,
  SongAnalysisShape,
} from "../src/index.ts";

const document = z.toJSONSchema(
  z
    .object({
      song: SongAnalysisShape,
      leaseRequest: LeaseRequestSchema,
      lease: LeaseSchema,
      progress: ProgressSchema,
      complete: CompleteSchema,
      fail: FailSchema,
      interpretRequest: InterpretRequestSchema,
      interpretation: InterpretationSchema,
    })
    .meta({ title: "WorkerContracts" }),
  { target: "draft-2020-12" },
);
const out = new URL("../contracts.schema.json", import.meta.url);
await Bun.write(out, `${JSON.stringify(document, null, 2)}\n`);
