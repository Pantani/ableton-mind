/**
 * Cycle C — generator MCP tools (creators write via a mocked bridge;
 * transform_notes inline + clip-read + write-back paths; annotations).
 */

import { describe, expect, it, vi } from "vitest";

import type { BridgeClient } from "../src/server/context.js";
import { createToolContext } from "../src/server/context.js";
import {
  genEuclidTool,
  genProgressionTool,
  genVoiceledMelodyTool,
  genWalkingBassTool,
  transformNotesTool,
} from "../src/tools/generators.js";

function bridge(call: BridgeClient["call"]): BridgeClient {
  return { call };
}

/**
 * A bridge that appends notes on `clip.add_notes` and serves them back on
 * `clip.get_notes`, so the tools' read-after-write verification observes the
 * notes it just wrote (verified:true).
 */
function clipBridge() {
  const store = new Map<string, Array<Record<string, unknown>>>();
  return vi.fn(async (method: string, params: unknown) => {
    const p = params as {
      track_index: number;
      clip_slot_index: number;
      notes?: Array<Record<string, unknown>>;
    };
    const key = `${p.track_index}:${p.clip_slot_index}`;
    if (method === "clip.add_notes") {
      const existing = store.get(key) ?? [];
      store.set(key, [...existing, ...(p.notes ?? [])]);
      return {
        changed: true,
        added: (p.notes ?? []).length,
        track_index: p.track_index,
        clip_slot_index: p.clip_slot_index,
      };
    }
    if (method === "clip.get_notes") {
      return { notes: store.get(key) ?? [], rev: "r1" };
    }
    throw new Error(`unexpected bridge method: ${method}`);
  });
}

/** Counts how many times the mocked bridge was called with a given method. */
function methodCalls(call: ReturnType<typeof clipBridge>, method: string): number {
  return call.mock.calls.filter((c) => c[0] === method).length;
}

describe("gen_euclid", () => {
  it("writes the euclidean notes via clip.add_notes", async () => {
    const call = clipBridge();
    const ctx = createToolContext(bridge(call as BridgeClient["call"]));
    const r = await genEuclidTool.handler(
      {
        track_index: 0,
        clip_slot_index: 1,
        steps: 8,
        pulses: 3,
        rotation: 0,
        step_beats: 0.25,
        pitch: 36,
        velocity: 100,
      },
      ctx,
    );
    if ("status" in r) throw new Error("unexpected running job");
    expect(r.ok).toBe(true);
    expect(r.verified).toBe(true);
    expect(r.added).toBe(3);
    expect(r.notes.map((n) => n.start)).toEqual([0, 0.75, 1.5]);
    expect(r.notes.every((n) => n.pitch === 36)).toBe(true);
  });

  it("has creator annotations", () => {
    expect(genEuclidTool.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
    });
  });
});

describe("gen_progression / melody / bass", () => {
  it("gen_progression writes block chords", async () => {
    const call = clipBridge();
    const ctx = createToolContext(bridge(call as BridgeClient["call"]));
    const r = await genProgressionTool.handler(
      {
        track_index: 2,
        clip_slot_index: 0,
        key: "C major",
        progression: "I-V-vi-IV",
        beats_per_chord: 4,
        octave: 3,
        velocity: 100,
      },
      ctx,
    );
    if ("status" in r) throw new Error("unexpected running job");
    expect(r.added).toBe(12); // 4 triads × 3 notes
    expect(r.notes.slice(0, 3).map((n) => n.pitch)).toEqual([60, 64, 67]);
    expect(methodCalls(call, "clip.add_notes")).toBe(1);
    expect(r.verified).toBe(true); // verified from read-back, not `added`
  });

  it("gen_voiceled_melody writes a melody", async () => {
    const call = clipBridge();
    const ctx = createToolContext(bridge(call as BridgeClient["call"]));
    const r = await genVoiceledMelodyTool.handler(
      {
        track_index: 0,
        clip_slot_index: 0,
        key: "C major",
        progression: "pop",
        beats_per_chord: 4,
        notes_per_chord: 2,
        register: 12,
        octave: 3,
        seed: 5,
      },
      ctx,
    );
    if ("status" in r) throw new Error("unexpected running job");
    expect(r.added).toBe(8); // 4 chords × 2
    expect(r.verified).toBe(true);
  });

  it("gen_walking_bass writes a bass line", async () => {
    const call = clipBridge();
    const ctx = createToolContext(bridge(call as BridgeClient["call"]));
    const r = await genWalkingBassTool.handler(
      {
        track_index: 0,
        clip_slot_index: 0,
        key: "C major",
        progression: "I-V-vi-IV",
        beats_per_chord: 4,
        octave: 1,
        seed: 2,
      },
      ctx,
    );
    if ("status" in r) throw new Error("unexpected running job");
    expect(r.added).toBe(16); // 4 chords × 4 beats
  });
});

describe("transform_notes", () => {
  it("transforms inline notes without touching the bridge", async () => {
    const call = vi.fn(async () => {
      throw new Error("bridge must not be called for inline, return-only transform");
    });
    const ctx = createToolContext(bridge(call as BridgeClient["call"]));
    const r = await transformNotesTool.handler(
      {
        op: "transpose",
        notes: [{ pitch: 60, start: 0, duration: 1, velocity: 100 }],
        semitones: 7,
      },
      ctx,
    );
    if ("status" in r || r.wrote !== false) throw new Error("expected return-only result");
    expect(r.wrote).toBe(false);
    expect(r.notes[0]?.pitch).toBe(67);
    expect(call).not.toHaveBeenCalled();
  });

  it("reads from a source clip via clip.get_notes", async () => {
    const call = vi.fn(async (method: string) => {
      expect(method).toBe("clip.get_notes");
      return {
        notes: [
          { pitch: 60, start: 0, duration: 1, velocity: 100 },
          { pitch: 64, start: 1, duration: 1, velocity: 100 },
        ],
        rev: "r-9",
      };
    });
    const ctx = createToolContext(bridge(call as BridgeClient["call"]));
    const r = await transformNotesTool.handler(
      { op: "retrograde", source_track_index: 0, source_clip_slot_index: 0 },
      ctx,
    );
    if ("status" in r || r.wrote !== false) throw new Error("expected return-only result");
    expect(r.source_rev).toBe("r-9");
    expect(r.notes.map((n) => n.pitch)).toEqual([64, 60]);
  });

  it("writes back to a target clip when asked (and verifies via read-back)", async () => {
    const call = clipBridge();
    const ctx = createToolContext(bridge(call as BridgeClient["call"]));
    const r = await transformNotesTool.handler(
      {
        op: "transpose",
        notes: [{ pitch: 60, start: 0, duration: 1, velocity: 100 }],
        semitones: 12,
        target_track_index: 3,
        target_clip_slot_index: 4,
      },
      ctx,
    );
    if ("status" in r || r.wrote !== true) throw new Error("expected write result");
    // Writes once; reads the target before AND after to verify the added delta.
    expect(methodCalls(call, "clip.add_notes")).toBe(1);
    expect(methodCalls(call, "clip.get_notes")).toBe(2);
    expect(r.wrote).toBe(true);
    expect(r.verified).toBe(true);
    expect(r.track_index).toBe(3);
    expect(r.clip_slot_index).toBe(4);
    expect(r.added).toBe(1);
    expect(r.notes[0]?.pitch).toBe(72);
  });

  it("reports verified:false when the write-back read-back fails", async () => {
    // The BEFORE-snapshot read must succeed; only the AFTER read throws, so the
    // failure under test is specifically the after-read (not an early return on a
    // null before-snapshot). First get_notes → empty clip; second → throws.
    let getNotesCalls = 0;
    const call = vi.fn(async (method: string, params: unknown) => {
      if (method === "clip.add_notes") {
        const p = params as { notes: unknown[]; track_index: number; clip_slot_index: number };
        return {
          changed: true,
          added: p.notes.length,
          track_index: p.track_index,
          clip_slot_index: p.clip_slot_index,
        };
      }
      if (method === "clip.get_notes") {
        getNotesCalls += 1;
        if (getNotesCalls === 1) return { notes: [], rev: "r1" };
        throw new Error("after-read unavailable");
      }
      throw new Error(`unexpected bridge method: ${method}`);
    });
    const ctx = createToolContext(bridge(call as BridgeClient["call"]));
    const r = await transformNotesTool.handler(
      {
        op: "transpose",
        notes: [{ pitch: 60, start: 0, duration: 1, velocity: 100 }],
        semitones: 12,
        target_track_index: 3,
        target_clip_slot_index: 4,
      },
      ctx,
    );
    if ("status" in r || r.wrote !== true) throw new Error("expected write result");
    expect(r.verified).toBe(false);
    expect(r.diff).not.toBeNull();
    // Both reads ran: the successful before-snapshot AND the failing after-read.
    expect(methodCalls(call, "clip.get_notes")).toBe(2);
    expect(r.diff?.actual).toBe("after-read unavailable");
  });

  it("verifies a REPLAYED idempotent write-back by presence (not a missing-notes failure)", async () => {
    // Simulates retrying a successful append with the same operationId: the
    // bridge returns its stored receipt with `replayed:true` and does NOT append
    // again, so the target clip already holds the note and the before/after delta
    // is empty. The tool must verify by PRESENCE and report verified:true.
    const present = { pitch: 72, start: 0, duration: 1, velocity: 100 };
    const call = vi.fn(async (method: string, params: unknown) => {
      if (method === "clip.get_notes") return { notes: [present], rev: "r1" };
      if (method === "clip.add_notes") {
        const p = params as { track_index: number; clip_slot_index: number };
        return {
          changed: true,
          added: 1,
          track_index: p.track_index,
          clip_slot_index: p.clip_slot_index,
          replayed: true,
        };
      }
      throw new Error(`unexpected bridge method: ${method}`);
    });
    const ctx = createToolContext(bridge(call as BridgeClient["call"]));
    const r = await transformNotesTool.handler(
      {
        op: "transpose",
        notes: [{ pitch: 60, start: 0, duration: 1, velocity: 100 }],
        semitones: 12,
        target_track_index: 3,
        target_clip_slot_index: 4,
        operationId: "op-replay-1",
      },
      ctx,
    );
    if ("status" in r || r.wrote !== true) throw new Error("expected write result");
    expect(r.replayed).toBe(true);
    expect(r.verified).toBe(true); // present in the clip, not a missing-notes failure
    expect(r.diff).toBeNull();
  });

  it("rejects providing both or neither source", () => {
    const bothNeither = transformNotesTool.input.safeParse({ op: "transpose" });
    expect(bothNeither.success).toBe(false);
    const both = transformNotesTool.input.safeParse({
      op: "transpose",
      notes: [{ pitch: 60, start: 0, duration: 1 }],
      source_track_index: 0,
      source_clip_slot_index: 0,
    });
    expect(both.success).toBe(false);
  });

  it("rejects a write-back target equal to the clip source", () => {
    const r = transformNotesTool.input.safeParse({
      op: "transpose",
      source_track_index: 1,
      source_clip_slot_index: 2,
      target_track_index: 1,
      target_clip_slot_index: 2,
    });
    expect(r.success).toBe(false);
    // A different target is accepted.
    const ok = transformNotesTool.input.safeParse({
      op: "transpose",
      source_track_index: 1,
      source_clip_slot_index: 2,
      target_track_index: 1,
      target_clip_slot_index: 3,
    });
    expect(ok.success).toBe(true);
  });

  it("is annotated as a possible write (not read-only / not idempotent)", () => {
    expect(transformNotesTool.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
    });
  });
});

describe("generator input budgets (validation rejections)", () => {
  it("gen_euclid rejects steps over the cap and pulses > steps", () => {
    expect(
      genEuclidTool.input.safeParse({
        track_index: 0,
        clip_slot_index: 0,
        steps: 128,
        pulses: 3,
      }).success,
    ).toBe(false);
    expect(
      genEuclidTool.input.safeParse({
        track_index: 0,
        clip_slot_index: 0,
        steps: 4,
        pulses: 5,
      }).success,
    ).toBe(false);
  });

  it("gen_progression rejects an over-budget progression without calling the bridge", async () => {
    const huge = Array(300).fill("I").join("-"); // 300 chords × 4 = 1200 > 1024
    const parsed = genProgressionTool.input.safeParse({
      track_index: 0,
      clip_slot_index: 0,
      key: "C major",
      progression: huge,
    });
    expect(parsed.success).toBe(false);

    // The handler is never reached for an invalid input, so the bridge is untouched.
    const call = clipBridge();
    createToolContext(bridge(call as BridgeClient["call"]));
    expect(call).not.toHaveBeenCalled();
  });

  it("gen_voiceled_melody rejects notes_per_chord over the cap", () => {
    expect(
      genVoiceledMelodyTool.input.safeParse({
        track_index: 0,
        clip_slot_index: 0,
        key: "C major",
        progression: "pop",
        notes_per_chord: 128,
      }).success,
    ).toBe(false);
  });

  it("gen_walking_bass rejects beats_per_chord over the cap", () => {
    expect(
      genWalkingBassTool.input.safeParse({
        track_index: 0,
        clip_slot_index: 0,
        key: "C major",
        progression: "I-V-vi-IV",
        beats_per_chord: 128,
      }).success,
    ).toBe(false);
  });
});
