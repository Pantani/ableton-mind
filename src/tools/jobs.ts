/**
 * MCP tools for the Jobs domain (Cycle B — contract `cycle-b-concurrency.md` §5/§7).
 *
 * Long bridge ops run as cooperative, re-scheduled slices and return
 * `{ status: "running", job_id, cancellable }` immediately (see
 * `src/server/guarded.ts`). These two read tools poll and control them:
 * - `job_status` — fetch the current record.
 * - `job_cancel` — request cancellation between slices (only if cancellable).
 *
 * Both are classified as reads (readOnlyHint: true) per the contract: they
 * inspect/steer job lifecycle, not the Live set.
 */

import { z } from "zod";

import { defineTool } from "../server/define-tool.js";

const jobStatusEnum = z.enum(["running", "done", "error", "cancelled"]);

/** Canonical job record returned by `job.status` / `job.cancel`. */
const jobRecordSchema = z.object({
  job_id: z.string(),
  method: z.string(),
  status: jobStatusEnum,
  cancellable: z.boolean(),
  result: z.unknown().optional(),
  error: z.unknown().optional(),
});

const jobOutputSchema = z.object({
  ok: z.literal(true),
  verified: z.literal(true),
  job: jobRecordSchema,
});

const jobIdInputSchema = z.object({
  job_id: z.string().min(1).describe("The job_id from a tool that returned status=running."),
});

export const jobStatusTool = defineTool({
  name: "job_status",
  description:
    "Read the current record of a background job by job_id: status (running/done/error/cancelled), " +
    "whether it is cancellable, and its result or error once finished. Use to poll a tool that " +
    'returned {status:"running", job_id}. Non-blocking and read-only.',
  input: jobIdInputSchema,
  output: jobOutputSchema,
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  handler: async (input, ctx) => {
    const raw = await ctx.bridge.call("job.status", { job_id: input.job_id });
    const job = jobRecordSchema.parse(raw);
    return { ok: true as const, verified: true as const, job };
  },
});

export const jobCancelTool = defineTool({
  name: "job_cancel",
  description:
    "Request cancellation of a background job by job_id. The job stops between cooperative slices " +
    "if it is cancellable; returns the resulting record. No effect on a job that is not cancellable " +
    "or already finished. Read-only with respect to the Live set.",
  input: jobIdInputSchema,
  output: jobOutputSchema,
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  handler: async (input, ctx) => {
    const raw = await ctx.bridge.call("job.cancel", { job_id: input.job_id });
    const job = jobRecordSchema.parse(raw);
    return { ok: true as const, verified: true as const, job };
  },
});
