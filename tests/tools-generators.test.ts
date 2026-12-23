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

/** A bridge that echoes add_notes count and asserts the method. */
function addNotesEcho() {
  return vi.fn(async (method: string, params: unknown) => {
    expect(method).toBe("clip.add_notes");
    const p = params as { track_index: number; clip_slot_index: number; notes: unknown[] };
    return {
      changed: true,
      added: p.notes.length,
      track_index: p.track_index,
      clip_slot_index: p.clip_slot_index,
    };
  });
}

describe("gen_euclid", () => {
  it("writes the euclidean notes via clip.add_notes", async () => {
    const call = addNotesEcho();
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
    const call = addNotesEcho();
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
    expect(call).toHaveBeenCalledOnce();
  });

  it("gen_voiceled_melody writes a melody", async () => {
    const call = addNotesEcho();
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
    const call = addNotesEcho();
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

  it("writes back to a target clip when asked", async () => {
    const calls: string[] = [];
    const call = vi.fn(async (method: string, params: unknown) => {
      calls.push(method);
      const p = params as { notes: unknown[]; track_index: number; clip_slot_index: number };
      return {
        changed: true,
        added: p.notes.length,
        track_index: p.track_index,
        clip_slot_index: p.clip_slot_index,
      };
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
    expect(calls).toEqual(["clip.add_notes"]);
    expect(r.wrote).toBe(true);
    expect(r.track_index).toBe(3);
    expect(r.clip_slot_index).toBe(4);
    expect(r.added).toBe(1);
    expect(r.notes[0]?.pitch).toBe(72);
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

  it("is annotated read-only (return-only is its default)", () => {
    expect(transformNotesTool.annotations).toEqual({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
    });
  });
});
