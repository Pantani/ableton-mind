/**
 * Cycle B — concurrency & integrity (server/TS side).
 *
 * Contract: `_workspace/contracts/cycle-b-concurrency.md` §7.
 * All tests use a fake BridgeClient `call` stub — no real network.
 *
 * Covers:
 * - expectedRev/operationId forwarding as expected_rev/operation_id (+ waived path).
 * - STATE_CONFLICT (-32010) and OPERATION_ID_REUSED (-32011) → typed client errors.
 * - rev / undo_excluded / replayed surfaced on guarded results.
 * - rev surfaced on in-scope read tools.
 * - job_status / job_cancel.
 * - running-shape ({status:"running",job_id,cancellable}) passthrough.
 */

import { describe, expect, it, vi } from "vitest";

import { JsonRpcRemoteError } from "../src/live-client/jsonrpc.js";
import type { BridgeClient } from "../src/server/context.js";
import { createToolContext } from "../src/server/context.js";
import {
  OperationIdReuseError,
  StateConflictError,
  asRunningJob,
  guardArgsShape,
  pickConcurrency,
  withGuardParams,
} from "../src/server/guarded.js";
import {
  clipAddNotesTool,
  clipSetLoopTool,
  clipSetNameTool,
  deviceGetParametersTool,
  deviceSetParameterTool,
  jobCancelTool,
  jobStatusTool,
  sessionGetInfoTool,
  setTempoTool,
  trackGetInfoTool,
  trackSetNameTool,
  trackSetVolumeTool,
} from "../src/tools/index.js";

function bridge(call: BridgeClient["call"]): BridgeClient {
  return { call };
}
function ctxFor(call: BridgeClient["call"]) {
  return createToolContext(bridge(call));
}

const REMOTE_CONFLICT = () =>
  new JsonRpcRemoteError({
    code: -32010,
    message: "stale rev",
    data: { current_rev: "abc123def456", recovery: "reread_replan" },
  });
const REMOTE_REUSE = () => new JsonRpcRemoteError({ code: -32011, message: "operation_id reused" });

// ---------------------------------------------------------------- forwarding

describe("guard args forwarding", () => {
  it("track_set_name forwards expectedRev/operationId as expected_rev/operation_id", async () => {
    const call = vi.fn(async (method: string, params: unknown) => {
      expect(method).toBe("track.set_name");
      expect(params).toEqual({
        index: 1,
        name: "Bass",
        expected_rev: "rev-1",
        operation_id: "op-1",
      });
      return { changed: true, before: "Track", after: "Bass" };
    });
    const r = await trackSetNameTool.handler(
      { index: 1, name: "Bass", expectedRev: "rev-1", operationId: "op-1" },
      ctxFor(call as BridgeClient["call"]),
    );
    expect(call).toHaveBeenCalledOnce();
    expect(r).toMatchObject({ ok: true, after: "Bass" });
  });

  it("omitting the guard args sends no expected_rev/operation_id keys (waived path)", async () => {
    const call = vi.fn(async (_m: string, params: unknown) => {
      expect(params).toEqual({ index: 1, name: "Bass" });
      expect(params).not.toHaveProperty("expected_rev");
      expect(params).not.toHaveProperty("operation_id");
      return { changed: true, before: "Track", after: "Bass" };
    });
    await trackSetNameTool.handler(
      { index: 1, name: "Bass" },
      ctxFor(call as BridgeClient["call"]),
    );
    expect(call).toHaveBeenCalledOnce();
  });

  it("device_set_parameter forwards guard args (by index, no extra lookup)", async () => {
    const call = vi.fn(async (method: string, params: unknown) => {
      expect(method).toBe("device.set_parameter");
      expect(params).toMatchObject({
        track_index: 0,
        device_index: 0,
        parameter_index: 2,
        value: 0.5,
        expected_rev: "d-rev",
        operation_id: "op-dev",
      });
      return { changed: true, name: "Cutoff", before: 0.1, after: 0.5 };
    });
    const r = await deviceSetParameterTool.handler(
      {
        track_index: 0,
        device_index: 0,
        parameter_index: 2,
        value: 0.5,
        expectedRev: "d-rev",
        operationId: "op-dev",
      },
      ctxFor(call as BridgeClient["call"]),
    );
    expect(call).toHaveBeenCalledOnce();
    expect(r).toMatchObject({ ok: true, resolved_from: "index" });
  });

  it("set_tempo and clip_set_loop forward guard args", async () => {
    const tempoCall = vi.fn(async (_m: string, params: unknown) => {
      expect(params).toMatchObject({ bpm: 120, expected_rev: "s-rev" });
      return { changed: true, before: 100, after: 120 };
    });
    await setTempoTool.handler(
      { bpm: 120, expectedRev: "s-rev" },
      ctxFor(tempoCall as BridgeClient["call"]),
    );

    const loopCall = vi.fn(async (_m: string, params: unknown) => {
      expect(params).toMatchObject({ operation_id: "op-loop" });
      return {
        changed: true,
        before: { loop_start: 0, loop_end: 4, looping: true },
        after: { loop_start: 0, loop_end: 8, looping: true },
      };
    });
    await clipSetLoopTool.handler(
      { track_index: 0, clip_slot_index: 0, loop_end: 8, operationId: "op-loop" },
      ctxFor(loopCall as BridgeClient["call"]),
    );
  });
});

// ------------------------------------------------------------- typed errors

describe("typed concurrency errors", () => {
  it("STATE_CONFLICT (-32010) surfaces as StateConflictError with current_rev/recovery", async () => {
    const call = vi.fn(async () => {
      throw REMOTE_CONFLICT();
    });
    await expect(
      trackSetNameTool.handler(
        { index: 0, name: "X", expectedRev: "stale" },
        ctxFor(call as BridgeClient["call"]),
      ),
    ).rejects.toBeInstanceOf(StateConflictError);

    try {
      await clipAddNotesTool.handler(
        {
          track_index: 0,
          clip_slot_index: 0,
          notes: [{ pitch: 60, start: 0, duration: 1 }],
          expectedRev: "stale",
        },
        ctxFor(call as BridgeClient["call"]),
      );
      throw new Error("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(StateConflictError);
      const e = err as StateConflictError;
      expect(e.code).toBe(-32010);
      expect(e.currentRev).toBe("abc123def456");
      expect(e.recovery).toBe("reread_replan");
      expect(e.message).toMatch(/re-read/i);
    }
  });

  it("OPERATION_ID_REUSED (-32011) surfaces as OperationIdReuseError", async () => {
    const call = vi.fn(async () => {
      throw REMOTE_REUSE();
    });
    await expect(
      trackSetVolumeTool.handler(
        { index: 0, volume: 0.5, operationId: "dup" },
        ctxFor(call as BridgeClient["call"]),
      ),
    ).rejects.toBeInstanceOf(OperationIdReuseError);
  });

  it("other remote errors pass through unchanged", async () => {
    const call = vi.fn(async () => {
      throw new JsonRpcRemoteError({ code: -32002, message: "object not found" });
    });
    await expect(
      setTempoTool.handler({ bpm: 120 }, ctxFor(call as BridgeClient["call"])),
    ).rejects.toBeInstanceOf(JsonRpcRemoteError);
  });
});

// ---------------------------------------------------- concurrency out fields

describe("concurrency fields surfaced on results", () => {
  it("rev / undo_excluded / replayed are surfaced when the bridge returns them", async () => {
    const call = vi.fn(async () => ({
      changed: true,
      before: "a",
      after: "b",
      rev: "newrev123",
      undo_excluded: ["name"],
      replayed: true,
    }));
    const r = await trackSetNameTool.handler(
      { index: 0, name: "b", operationId: "op" },
      ctxFor(call as BridgeClient["call"]),
    );
    expect(r).toMatchObject({ rev: "newrev123", undo_excluded: ["name"], replayed: true });
    // Output schema accepts the enriched result.
    expect(trackSetNameTool.output.safeParse(r).success).toBe(true);
  });

  it("absent concurrency fields are omitted (backward compatible)", async () => {
    const call = vi.fn(async () => ({ changed: true, before: "a", after: "b" }));
    const r = (await trackSetNameTool.handler(
      { index: 0, name: "b" },
      ctxFor(call as BridgeClient["call"]),
    )) as Record<string, unknown>;
    expect(r).not.toHaveProperty("rev");
    expect(r).not.toHaveProperty("undo_excluded");
    expect(r).not.toHaveProperty("replayed");
  });
});

// ----------------------------------------------------------- read tool revs

describe("read tools surface rev", () => {
  it("track_get_info passes rev through", async () => {
    const call = vi.fn(async () => ({
      index: 0,
      name: "Drums",
      color_index: 1,
      is_midi: true,
      is_audio: false,
      mute: false,
      solo: false,
      arm: false,
      volume: 0.8,
      volume_db: -3,
      panning: 0,
      num_sends: 2,
      num_clip_slots: 8,
      num_clips: 1,
      num_devices: 0,
      rev: "trackrev1",
    }));
    const r = await trackGetInfoTool.handler({ index: 0 }, ctxFor(call as BridgeClient["call"]));
    expect(r.rev).toBe("trackrev1");
  });

  it("session_get_info passes rev through", async () => {
    const call = vi.fn(async () => ({
      name: "Song",
      num_tracks: 2,
      num_return_tracks: 1,
      has_master: true,
      tempo: 120,
      time_signature: { numerator: 4, denominator: 4 },
      is_playing: false,
      song_time: 0,
      song_length: 16,
      root_note: 0,
      scale_name: "Major",
      rev: "songrev1",
    }));
    const r = await sessionGetInfoTool.handler({}, ctxFor(call as BridgeClient["call"]));
    expect(r.rev).toBe("songrev1");
  });

  it("device_get_parameters passes rev through", async () => {
    const call = vi.fn(async () => ({
      device_name: "Operator",
      class_name: "Operator",
      parameters: [],
      total: 0,
      rev: "devrev1",
    }));
    const r = await deviceGetParametersTool.handler(
      { track_index: 0, device_index: 0 },
      ctxFor(call as BridgeClient["call"]),
    );
    expect(r.rev).toBe("devrev1");
  });

  it("read tools still parse without rev (optional)", async () => {
    const call = vi.fn(async () => ({
      name: "Song",
      num_tracks: 0,
      num_return_tracks: 0,
      has_master: false,
      tempo: 120,
      time_signature: { numerator: 4, denominator: 4 },
      is_playing: false,
      song_time: 0,
      song_length: 0,
      root_note: 0,
      scale_name: "Major",
    }));
    const r = await sessionGetInfoTool.handler({}, ctxFor(call as BridgeClient["call"]));
    expect(r).not.toHaveProperty("rev");
    expect(sessionGetInfoTool.output.safeParse(r).success).toBe(true);
  });
});

// --------------------------------------------------------------- job tools

describe("job tools", () => {
  const RECORD = {
    job_id: "job-1",
    method: "system._demo_job",
    status: "running" as const,
    cancellable: true,
  };

  it("job_status reads the record (read-only hint)", async () => {
    const call = vi.fn(async (method: string, params: unknown) => {
      expect(method).toBe("job.status");
      expect(params).toEqual({ job_id: "job-1" });
      return RECORD;
    });
    const r = await jobStatusTool.handler(
      { job_id: "job-1" },
      ctxFor(call as BridgeClient["call"]),
    );
    expect(r.job.status).toBe("running");
    expect(r.job.cancellable).toBe(true);
    expect(jobStatusTool.annotations?.readOnlyHint).toBe(true);
    expect(jobCancelTool.annotations?.readOnlyHint).toBe(true);
  });

  it("job_cancel returns the resulting record", async () => {
    const call = vi.fn(async (method: string) => {
      expect(method).toBe("job.cancel");
      return { ...RECORD, status: "cancelled", cancellable: false };
    });
    const r = await jobCancelTool.handler(
      { job_id: "job-1" },
      ctxFor(call as BridgeClient["call"]),
    );
    expect(r.job.status).toBe("cancelled");
  });

  it("job_status carries result/error once finished", async () => {
    const call = vi.fn(async () => ({
      job_id: "job-2",
      method: "freeze",
      status: "done",
      cancellable: false,
      result: { frozen: true },
    }));
    const r = await jobStatusTool.handler(
      { job_id: "job-2" },
      ctxFor(call as BridgeClient["call"]),
    );
    expect(r.job.status).toBe("done");
    expect(r.job.result).toEqual({ frozen: true });
  });
});

// ------------------------------------------------------ running passthrough

describe("running-shape passthrough", () => {
  const running = { status: "running" as const, job_id: "job-9", cancellable: true };

  it("a guarded mutation returns the running shape without blocking", async () => {
    const call = vi.fn(async () => running);
    const r = (await trackSetVolumeTool.handler(
      { index: 0, volume: 0.5 },
      ctxFor(call as BridgeClient["call"]),
    )) as Record<string, unknown>;
    expect(r).toEqual(running);
    // The tool's output schema (union) accepts the running shape.
    expect(trackSetVolumeTool.output.safeParse(r).success).toBe(true);
  });

  it("clip_add_notes passes the running shape through", async () => {
    const call = vi.fn(async () => running);
    const r = await clipAddNotesTool.handler(
      { track_index: 0, clip_slot_index: 0, notes: [{ pitch: 60, start: 0, duration: 1 }] },
      ctxFor(call as BridgeClient["call"]),
    );
    expect(r).toEqual(running);
  });
});

// --------------------------------------------------------------- unit helpers

describe("guarded helpers (unit)", () => {
  it("withGuardParams only attaches supplied keys", () => {
    expect(withGuardParams({ a: 1 }, {})).toEqual({ a: 1 });
    expect(withGuardParams({ a: 1 }, { expectedRev: "r" })).toEqual({ a: 1, expected_rev: "r" });
    expect(withGuardParams({ a: 1 }, { operationId: "o" })).toEqual({ a: 1, operation_id: "o" });
  });

  it("pickConcurrency extracts only present fields", () => {
    expect(pickConcurrency({ foo: 1 })).toEqual({});
    expect(pickConcurrency({ rev: "r", replayed: false })).toEqual({ rev: "r", replayed: false });
    expect(pickConcurrency(null)).toEqual({});
  });

  it("asRunningJob detects the running shape only", () => {
    expect(asRunningJob({ status: "running", job_id: "j" })).toEqual({
      status: "running",
      job_id: "j",
    });
    expect(asRunningJob({ changed: true })).toBeNull();
    expect(asRunningJob({ status: "done", job_id: "j" })).toBeNull();
  });
});

describe("empty guard args", () => {
  // The bridge treats "" as absent, so accepting it would silently disable the
  // conflict check or the replay protection the caller asked for.
  it.each(["expectedRev", "operationId"] as const)("rejects an empty %s", (key) => {
    expect(guardArgsShape[key].safeParse("").success).toBe(false);
    expect(guardArgsShape[key].safeParse("x").success).toBe(true);
    expect(guardArgsShape[key].safeParse(undefined).success).toBe(true);
  });
});
