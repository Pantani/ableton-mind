/**
 * Cycle C — compact clip notation parse/render + the two notation tools.
 */

import { describe, expect, it, vi } from "vitest";

import type { GenNote } from "../src/generators/types.js";
import { parseNotation, renderNotation } from "../src/notation/clip-notation.js";
import type { BridgeClient } from "../src/server/context.js";
import { createToolContext } from "../src/server/context.js";
import { clipReadNotationTool, clipWriteNotationTool } from "../src/tools/notation.js";

function bridge(call: BridgeClient["call"]): BridgeClient {
  return { call };
}

describe("clip notation parse/render", () => {
  it("parses the documented example", () => {
    const notes = parseNotation("1|1 C3 1/4 v100; 1|3 E3; 2|1 G3 1/2");
    expect(notes).toEqual([
      { pitch: 60, start: 0, duration: 1, velocity: 100 },
      { pitch: 64, start: 2, duration: 1, velocity: 100 },
      { pitch: 67, start: 4, duration: 2, velocity: 100 },
    ]);
  });

  it("accepts raw MIDI numbers and bar.beat positions", () => {
    const notes = parseNotation("1.1 60 1/8 v64");
    expect(notes).toEqual([{ pitch: 60, start: 0, duration: 0.5, velocity: 64 }]);
  });

  it("round-trips render -> parse losslessly", () => {
    const notes: GenNote[] = [
      { pitch: 60, start: 0, duration: 1, velocity: 100 },
      { pitch: 64, start: 2, duration: 0.5, velocity: 90 },
      { pitch: 67, start: 4, duration: 2, velocity: 80, mute: true },
    ];
    const text = renderNotation(notes);
    expect(parseNotation(text)).toEqual(notes);
  });

  it("round-trips parse -> render -> parse", () => {
    const text = "1|1 C3 1/4 v100; 1|2.5 F#4 1/8 v70; 2|1 48 1/2 v110 x";
    const once = parseNotation(text);
    const twice = parseNotation(renderNotation(once));
    expect(twice).toEqual(once);
  });

  it("ignores comments and blank events", () => {
    const notes = parseNotation("// header\n1|1 C3; // trailing\n\n");
    expect(notes).toHaveLength(1);
  });

  it("rejects malformed events", () => {
    expect(() => parseNotation("C3")).toThrow();
    expect(() => parseNotation("1|1 H9")).toThrow();
  });
});

describe("clipWriteNotationTool", () => {
  it("parses notation and writes via clip.add_notes", async () => {
    const call = vi.fn(async (method: string, params: unknown) => {
      expect(method).toBe("clip.add_notes");
      const p = params as { track_index: number; clip_slot_index: number; notes: unknown[] };
      expect(p.track_index).toBe(1);
      expect(p.clip_slot_index).toBe(2);
      return {
        changed: true,
        added: p.notes.length,
        track_index: p.track_index,
        clip_slot_index: p.clip_slot_index,
      };
    });
    const ctx = createToolContext(bridge(call as BridgeClient["call"]));
    const r = await clipWriteNotationTool.handler(
      {
        track_index: 1,
        clip_slot_index: 2,
        notation: "1|1 C3 1/4 v100; 1|3 E3",
        beats_per_bar: 4,
        beats_per_whole_note: 4,
        default_velocity: 100,
      },
      ctx,
    );
    if ("status" in r) throw new Error("unexpected running job");
    expect(r.ok).toBe(true);
    expect(r.parsed).toBe(2);
    expect(r.added).toBe(2);
    expect(r.verified).toBe(true);
    expect(r.notes).toHaveLength(2);
  });

  it("annotations mark it as a write", () => {
    expect(clipWriteNotationTool.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
    });
  });
});

describe("clipReadNotationTool", () => {
  it("reads via clip.get_notes and renders notation", async () => {
    const call = vi.fn(async (method: string) => {
      expect(method).toBe("clip.get_notes");
      return {
        notes: [
          { pitch: 60, start: 0, duration: 1, velocity: 100 },
          { pitch: 67, start: 2, duration: 2, velocity: 80 },
        ],
        rev: "clip-7",
      };
    });
    const ctx = createToolContext(bridge(call as BridgeClient["call"]));
    const r = await clipReadNotationTool.handler(
      {
        track_index: 0,
        clip_slot_index: 0,
        beats_per_bar: 4,
        beats_per_whole_note: 4,
      },
      ctx,
    );
    expect(r.ok).toBe(true);
    expect(r.count).toBe(2);
    expect(r.rev).toBe("clip-7");
    expect(r.notation).toContain("C3");
    // Round-trips back to the same notes.
    expect(parseNotation(r.notation)).toEqual(r.notes);
  });

  it("annotations mark it as read-only", () => {
    expect(clipReadNotationTool.annotations).toEqual({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
    });
  });
});
