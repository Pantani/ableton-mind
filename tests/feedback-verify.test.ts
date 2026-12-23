/**
 * Tests for the generic verify loop.
 */

import { describe, expect, it } from "vitest";

import {
  snapshotClipNotes,
  verifyNotesPresent,
  verifyNotesWritten,
} from "../src/feedback/readback.js";
import { UNVERIFIABLE, verifyAll, verifyField } from "../src/feedback/verify.js";
import type { GenNote } from "../src/generators/types.js";
import type { BridgeClient } from "../src/server/context.js";

describe("verifyField", () => {
  it("numbers: equal within tolerance", () => {
    const r = verifyField(120.0, 120.0001, { tolerance: 1e-3, field: "tempo" });
    expect(r.ok).toBe(true);
    expect(r.diff).toBeNull();
  });

  it("numbers: outside tolerance", () => {
    const r = verifyField(120.0, 121.0, { tolerance: 1e-3, field: "tempo" });
    expect(r.ok).toBe(false);
    expect(r.diff).toEqual({
      field: "tempo",
      intent: 120.0,
      actual: 121.0,
      tolerance: 1e-3,
    });
  });

  it("strings: equal", () => {
    const r = verifyField("Bass", "Bass", { field: "name" });
    expect(r.ok).toBe(true);
  });

  it("strings: different", () => {
    const r = verifyField("Bass", "Lead", { field: "name" });
    expect(r.ok).toBe(false);
    expect(r.diff?.actual).toBe("Lead");
  });

  it("booleans: equal", () => {
    expect(verifyField(true, true).ok).toBe(true);
    expect(verifyField(false, false).ok).toBe(true);
  });

  it("default field name is 'value'", () => {
    const r = verifyField(1, 2);
    expect(r.diff?.field).toBe("value");
  });
});

describe("verifyAll", () => {
  it("AND of multiple verifies; returns first failure", () => {
    const r = verifyAll(
      verifyField(1, 1, { field: "a" }),
      verifyField(2, 3, { field: "b" }),
      verifyField(4, 4, { field: "c" }),
    );
    expect(r.ok).toBe(false);
    expect(r.diff?.field).toBe("b");
  });

  it("all pass → ok=true", () => {
    const r = verifyAll(verifyField(1, 1, { field: "a" }), verifyField("x", "x", { field: "b" }));
    expect(r.ok).toBe(true);
  });

  it("empty → ok=true", () => {
    expect(verifyAll().ok).toBe(true);
  });
});

describe("UNVERIFIABLE", () => {
  it("is always passing", () => {
    expect(UNVERIFIABLE.ok).toBe(true);
    expect(UNVERIFIABLE.diff).toBeNull();
  });
});

const loc = { track_index: 0, clip_slot_index: 0 };

/** A bridge whose `clip.get_notes` returns the given notes. */
function bridgeReturning(notes: readonly unknown[]): BridgeClient {
  return { call: async () => ({ notes, rev: "r1" }) } as unknown as BridgeClient;
}

/** A bridge whose reads raise (the bridge now throws on read failure). */
function bridgeThrowing(): BridgeClient {
  return {
    call: async () => {
      throw new Error("read failed");
    },
  } as unknown as BridgeClient;
}

describe("verifyNotesWritten (delta)", () => {
  const nA: GenNote = { pitch: 60, start: 0, duration: 1, velocity: 100 };
  const nB: GenNote = { pitch: 64, start: 1, duration: 1, velocity: 100 };

  it("verifies a clean append — before empty, after holds the added notes", async () => {
    const r = await verifyNotesWritten(bridgeReturning([nA, nB]), loc, [nA, nB], []);
    expect(r.ok).toBe(true);
    expect(r.diff).toBeNull();
  });

  it("appends to a non-empty clip and verifies only the delta", async () => {
    // before held nA; nB is the intended addition; after holds both.
    const r = await verifyNotesWritten(bridgeReturning([nA, nB]), loc, [nB], [nA]);
    expect(r.ok).toBe(true);
    expect(r.diff).toBeNull();
  });

  it("does NOT mask a failed/empty add behind a pre-existing identical note", async () => {
    // before already had nA; the add added nothing, so after === before.
    const r = await verifyNotesWritten(bridgeReturning([nA]), loc, [nA], [nA]);
    expect(r.ok).toBe(false);
    expect(r.diff).toEqual({ field: "notes", intent: 1, actual: 0 });
  });

  it("detects a duration mismatch in the written note", async () => {
    const intended: GenNote = { pitch: 60, start: 0, duration: 1, velocity: 100 };
    const landed: GenNote = { pitch: 60, start: 0, duration: 2, velocity: 100 };
    const r = await verifyNotesWritten(bridgeReturning([landed]), loc, [intended], []);
    expect(r.ok).toBe(false);
    expect(r.diff?.field).toBe("notes");
  });

  it("detects a velocity mismatch in the written note", async () => {
    const intended: GenNote = { pitch: 60, start: 0, duration: 1, velocity: 100 };
    const landed: GenNote = { pitch: 60, start: 0, duration: 1, velocity: 40 };
    const r = await verifyNotesWritten(bridgeReturning([landed]), loc, [intended], []);
    expect(r.ok).toBe(false);
  });

  it("flags a count drift even when every intended note is present", async () => {
    // one note intended, but two identical notes appeared (count grew by 2).
    const r = await verifyNotesWritten(bridgeReturning([nA, nA]), loc, [nA], []);
    expect(r.ok).toBe(false);
  });

  it("verifies an append that OMITTED velocity (bridge defaults it to 100)", async () => {
    // The write omits velocity; the bridge stores 100 and the read-back carries
    // v100. The intended note (no velocity) must key to the bridge default so the
    // match holds — otherwise a landed write would read as verified:false.
    const intended: GenNote = { pitch: 60, start: 0, duration: 1 };
    const landed: GenNote = { pitch: 60, start: 0, duration: 1, velocity: 100 };
    const r = await verifyNotesWritten(bridgeReturning([landed]), loc, [intended], []);
    expect(r.ok).toBe(true);
    expect(r.diff).toBeNull();
  });

  it("does NOT verify when an intended mute:true lands as mute:false", async () => {
    // mute is part of the key (bridge serializes it, default false). An intended
    // muted note stored unmuted is a mismatch, not a false positive.
    const intended: GenNote = { pitch: 60, start: 0, duration: 1, velocity: 100, mute: true };
    const landed: GenNote = { pitch: 60, start: 0, duration: 1, velocity: 100, mute: false };
    const r = await verifyNotesWritten(bridgeReturning([landed]), loc, [intended], []);
    expect(r.ok).toBe(false);
    expect(r.diff).toEqual({ field: "notes", intent: 1, actual: 0 });
  });

  it("reports unavailable when the before-snapshot is null", async () => {
    const r = await verifyNotesWritten(bridgeReturning([nA]), loc, [nA], null);
    expect(r.ok).toBe(false);
    expect(r.diff).toEqual({
      field: "readback",
      intent: "added notes verified",
      actual: "before-read unavailable",
    });
  });

  it("reports unavailable when the after-read throws", async () => {
    const r = await verifyNotesWritten(bridgeThrowing(), loc, [nA], []);
    expect(r.ok).toBe(false);
    expect(r.diff?.field).toBe("readback");
    expect(r.diff?.actual).toBe("after-read unavailable");
  });
});

describe("verifyNotesPresent (replay)", () => {
  const nA: GenNote = { pitch: 60, start: 0, duration: 1, velocity: 100 };
  const nB: GenNote = { pitch: 64, start: 1, duration: 1, velocity: 100 };

  it("verifies when every intended note is present (no count-growth required)", async () => {
    const r = await verifyNotesPresent(bridgeReturning([nA, nB]), loc, [nA, nB]);
    expect(r.ok).toBe(true);
    expect(r.diff).toBeNull();
  });

  it("verifies presence even in a clip that already held extra notes", async () => {
    const extra: GenNote = { pitch: 48, start: 4, duration: 1, velocity: 80 };
    const r = await verifyNotesPresent(bridgeReturning([extra, nA]), loc, [nA]);
    expect(r.ok).toBe(true);
  });

  it("fails when an intended note is absent", async () => {
    const r = await verifyNotesPresent(bridgeReturning([nA]), loc, [nA, nB]);
    expect(r.ok).toBe(false);
    expect(r.diff).toEqual({ field: "notes", intent: 2, actual: 1 });
  });

  it("reports unavailable when the read throws", async () => {
    const r = await verifyNotesPresent(bridgeThrowing(), loc, [nA]);
    expect(r.ok).toBe(false);
    expect(r.diff?.field).toBe("readback");
    expect(r.diff?.actual).toBe("read unavailable");
  });
});

describe("snapshotClipNotes", () => {
  it("returns the parsed notes", async () => {
    const n = { pitch: 60, start: 0, duration: 1, velocity: 100 };
    expect(await snapshotClipNotes(bridgeReturning([n]), loc)).toEqual([n]);
  });

  it("returns null when the read throws (bridge raised)", async () => {
    expect(await snapshotClipNotes(bridgeThrowing(), loc)).toBeNull();
  });
});
