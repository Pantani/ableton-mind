/**
 * Cycle B — concurrency & integrity helpers (contract `cycle-b-concurrency.md`).
 *
 * Realizes the **server** half of the contract:
 * - optional `expectedRev` / `operationId` tool args forwarded as
 *   `expected_rev` / `operation_id` (§7).
 * - typed client errors for STATE_CONFLICT (-32010) and OPERATION_ID_REUSED
 *   (-32011) with the recovery hint (§7).
 * - surfacing `rev` / `undo_excluded` / `replayed` from guarded results (§7).
 * - the `{ status: "running", job_id, cancellable }` passthrough shape so a
 *   bridge op converted to a cooperative job never blocks the tool (§5/§7).
 *
 * Guiding principle (§ contract): **low-friction, enforced-when-used.** Omitting
 * `expectedRev`/`operationId` keeps the pre-Cycle-B behavior exactly.
 */

import { z } from "zod";

import { ABLETON_MIND_ERRORS, JsonRpcRemoteError } from "../live-client/jsonrpc.js";
import type { BridgeClient } from "./context.js";

export const STATE_CONFLICT_CODE = ABLETON_MIND_ERRORS.STATE_CONFLICT;
export const OPERATION_ID_REUSED_CODE = ABLETON_MIND_ERRORS.OPERATION_ID_REUSED;

// ---------- optional guard args (input) ----------------------------------

/**
 * Input shape fragment added to every guarded mutation tool. Both are optional:
 * when absent the guard is waived and behavior is identical to pre-Cycle-B.
 * Empty strings are rejected: the bridge treats "" as absent, which would
 * silently drop the protection the caller asked for.
 */
export const guardArgsShape = {
  expectedRev: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Optimistic-concurrency token from a prior read of this scope (e.g. track_get_info.rev). " +
        "When set, the bridge rejects the write with a state conflict if the scope changed since. " +
        "Omit to skip the check.",
    ),
  operationId: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Idempotency key. Replaying the same operationId with identical args returns the stored " +
        "result (replayed=true) instead of re-executing. Reusing it with different args is rejected.",
    ),
} as const;

/** The parsed guard args, as they arrive on a tool handler's input. */
export interface GuardArgs {
  expectedRev?: string;
  operationId?: string;
}

/**
 * Merges guard args into a bridge param object under the contract's snake_case
 * names. Only attaches a key when the caller supplied it (keeps the waived path
 * byte-for-byte identical to today's requests).
 */
export function withGuardParams<T extends Record<string, unknown>>(
  base: T,
  guard: GuardArgs,
): T & { expected_rev?: string; operation_id?: string } {
  const out: T & { expected_rev?: string; operation_id?: string } = { ...base };
  if (guard.expectedRev !== undefined) out.expected_rev = guard.expectedRev;
  if (guard.operationId !== undefined) out.operation_id = guard.operationId;
  return out;
}

// ---------- typed client errors ------------------------------------------

/**
 * Raised when the bridge rejects a guarded write because `expected_rev` is
 * stale (-32010). Carries the recovery hint so the caller can re-read and retry.
 */
export class StateConflictError extends Error {
  public readonly code = STATE_CONFLICT_CODE;
  public readonly currentRev?: string;
  public readonly recovery: string;

  constructor(data?: unknown) {
    const parsed = stateConflictDataSchema.safeParse(data);
    const currentRev = parsed.success ? parsed.data.current_rev : undefined;
    const recovery = (parsed.success && parsed.data.recovery) || "reread_replan";
    const suffix = currentRev ? ` (current_rev=${currentRev})` : "";
    super(
      `state conflict: the target changed since your last read. Re-read the scope to get a fresh rev, then replan and retry${suffix}.`,
    );
    this.name = "StateConflictError";
    this.currentRev = currentRev;
    this.recovery = recovery;
  }
}

/**
 * Raised when an `operation_id` is reused with different `(method, params)`
 * (-32011). The safe response is a fresh operationId, not a retry.
 */
export class OperationIdReuseError extends Error {
  public readonly code = OPERATION_ID_REUSED_CODE;

  constructor(message?: string) {
    super(
      message ??
        "operation_id reused with different arguments. Use a new operationId for a new operation.",
    );
    this.name = "OperationIdReuseError";
  }
}

const stateConflictDataSchema = z.object({
  current_rev: z.string().optional(),
  recovery: z.string().optional(),
});

/**
 * Maps a bridge remote error to a typed Cycle-B error when the code matches.
 * Any other error (including other `JsonRpcRemoteError`s and transport errors)
 * passes through unchanged.
 */
export function mapGuardedError(err: unknown): unknown {
  if (err instanceof JsonRpcRemoteError) {
    if (err.code === STATE_CONFLICT_CODE) return new StateConflictError(err.data);
    if (err.code === OPERATION_ID_REUSED_CODE) return new OperationIdReuseError(err.message);
  }
  return err;
}

/**
 * Calls a guarded bridge method: forwards the optional guard params and
 * re-maps STATE_CONFLICT / OPERATION_ID_REUSED into typed errors. Returns the
 * raw bridge result (the handler then parses + surfaces concurrency fields).
 */
export async function callGuarded<TResult = unknown>(
  bridge: BridgeClient,
  method: string,
  params: Record<string, unknown>,
  guard: GuardArgs,
): Promise<TResult> {
  try {
    return await bridge.call<TResult>(method, withGuardParams(params, guard));
  } catch (err) {
    throw mapGuardedError(err);
  }
}

// ---------- concurrency fields on results --------------------------------

/**
 * Output schema fragment for guarded mutation results. All three are optional
 * so a bridge that doesn't send them (or a waived call) still validates.
 */
export const concurrencyOutputShape = {
  rev: z
    .string()
    .optional()
    .describe("New scope rev after this change; feed it to a later expectedRev."),
  undo_excluded: z
    .array(z.string())
    .optional()
    .describe("Properties this call wrote that Live cannot undo (empty/absent when none)."),
  replayed: z
    .boolean()
    .optional()
    .describe("True when this result was replayed from a stored idempotency receipt."),
} as const;

const concurrencyFieldsSchema = z.object({
  rev: z.string().optional(),
  undo_excluded: z.array(z.string()).optional(),
  replayed: z.boolean().optional(),
});

/**
 * Extracts `rev` / `undo_excluded` / `replayed` from a raw bridge result,
 * omitting any that are absent. Safe on any value.
 */
export function pickConcurrency(raw: unknown): {
  rev?: string;
  undo_excluded?: string[];
  replayed?: boolean;
} {
  const parsed = concurrencyFieldsSchema.safeParse(raw);
  if (!parsed.success) return {};
  const out: { rev?: string; undo_excluded?: string[]; replayed?: boolean } = {};
  if (parsed.data.rev !== undefined) out.rev = parsed.data.rev;
  if (parsed.data.undo_excluded !== undefined) out.undo_excluded = parsed.data.undo_excluded;
  if (parsed.data.replayed !== undefined) out.replayed = parsed.data.replayed;
  return out;
}

// ---------- running-job passthrough --------------------------------------

/**
 * The non-blocking shape a long bridge op returns when it is dispatched as a
 * cooperative job (§5). Tools surface it verbatim instead of waiting.
 */
export const runningJobSchema = z.object({
  status: z.literal("running"),
  job_id: z.string(),
  cancellable: z.boolean().optional(),
});
export type RunningJob = z.infer<typeof runningJobSchema>;

/**
 * Returns the normalized running-job shape if `raw` is one, else `null`.
 * Used by guarded handlers to pass the job through without blocking.
 */
export function asRunningJob(raw: unknown): RunningJob | null {
  const parsed = runningJobSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}
