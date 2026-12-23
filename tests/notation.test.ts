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

  it("round-trips small/fractional durations without precision loss or a rejected 'b0'", () => {
    // A triplet-eighth is 1/3 beat — not expressible as a power-of-two fraction,
    // so it renders as a `b<beats>` literal and must survive the round-trip.
    const third: GenNote[] = [{ pitch: 60, start: 0, duration: 1 / 3, velocity: 100 }];
    const thirdText = renderNotation(third);
    expect(thirdText).not.toContain("b0 "); // never a bare/zero duration
    expect(parseNotation(thirdText)).toEqual(third);

    // A tiny positive duration must not collapse to a rejected `b0`.
    const tiny: GenNote[] = [{ pitch: 64, start: 0, duration: 1e-7, velocity: 100 }];
    const tinyText = renderNotation(tiny);
    expect(() => parseNotation(tinyText)).not.toThrow();
    expect(parseNotation(tinyText)).toEqual(tiny);
  });

  it("renders a 1e-21 duration as a parseable decimal (never exponential)", () => {
    // `toString()` gives "1e-21"; the renderer must expand it to a plain decimal
    // the parser accepts (the `b<beats>` / fraction grammar has no `e`).
    const n: GenNote[] = [{ pitch: 60, start: 0, duration: 1e-21, velocity: 100 }];
    const text = renderNotation(n);
    expect(text).not.toMatch(/[eE]/); // never an exponential form
    expect(() => parseNotation(text)).not.toThrow();
    expect(parseNotation(text)).toEqual(n);
  });

  it("round-trips a 1|1 + 1/3-beat position with no float drift", () => {
    // start = 1/3 beat. The old add-1/subtract-1 position math parsed this back
    // as 0.33333333333333326; the split int/frac math must recover 1/3 exactly.
    const n: GenNote[] = [{ pitch: 60, start: 1 / 3, duration: 1, velocity: 100 }];
    const text = renderNotation(n);
    const back = parseNotation(text);
    expect(back[0]?.start).toBe(1 / 3); // exact, not 0.33333333333333326
    expect(back).toEqual(n);
  });

  it("renders a bar-boundary position with float residue to a parseable beat", () => {
    // start=1.7 with beatsPerBar=0.1: the offset computation leaves ~-2.22e-16,
    // which without normalization rendered an invalid `18|0.9999999999999998`
    // (beat < 1, rejected by the parser). It must render a valid beat and
    // round-trip stably.
    const n: GenNote[] = [{ pitch: 60, start: 1.7, duration: 1, velocity: 100 }];
    const opts = { beatsPerBar: 0.1 };
    const text = renderNotation(n, opts);
    expect(text).toContain("18|1"); // the downbeat of bar 18, not `18|0.999…`
    expect(() => parseNotation(text, opts)).not.toThrow();
    const back = parseNotation(text, opts);
    expect(back[0]?.start).toBeCloseTo(1.7, 10);
    // Stable round-trip: re-rendering the parsed note yields the same text.
    expect(renderNotation(back, opts)).toBe(text);
  });

  it("preserves a near-integer fractional start instead of snapping it up", () => {
    // start=3.9999999999 (default beatsPerBar=4) is a genuine non-negative
    // fractional offset a hair below beat 5. It must NOT snap to `1|5` (which
    // parses back to start=4, shifting the timing); it round-trips exactly.
    const n: GenNote[] = [{ pitch: 60, start: 3.9999999999, duration: 1, velocity: 100 }];
    const text = renderNotation(n);
    expect(text).toContain("1|4.9999999999"); // beat 4 + .9999999999, not `1|5`
    const back = parseNotation(text);
    expect(back[0]?.start).toBe(3.9999999999);
    expect(back[0]?.start).not.toBe(4);
  });

  it("renders a near-fraction duration as a decimal so it round-trips exactly", () => {
    // 1.0000000001 beats is within the fraction tolerance of 1/4 (= 1 beat), but
    // emitting `1/4` would parse back to 1 — lossy. It must fall back to the
    // plain-decimal form and round-trip to itself.
    const n: GenNote[] = [{ pitch: 60, start: 0, duration: 1.0000000001, velocity: 100 }];
    const text = renderNotation(n);
    expect(text).toContain("b1.0000000001"); // decimal form, not `1/4`
    const back = parseNotation(text);
    expect(back[0]?.duration).toBe(1.0000000001);
    expect(back[0]?.duration).not.toBe(1);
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

/**
 * Stateful bridge: stores appended notes and serves them back on
 * `clip.get_notes` so the tool's read-after-write verification passes.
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
      store.set(key, [...(store.get(key) ?? []), ...(p.notes ?? [])]);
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

describe("clipWriteNotationTool", () => {
  it("parses notation and writes via clip.add_notes (verifying via read-back)", async () => {
    const call = clipBridge();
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

  it("does not report verified:true when a pre-existing identical note masks a no-op add", async () => {
    // The clip already holds C3@1|1; the add lands nothing (added:0) and the
    // before/after snapshots are identical. Presence alone must NOT verify it.
    const pre = { pitch: 60, start: 0, duration: 1, velocity: 100 };
    const call = vi.fn(async (method: string) => {
      if (method === "clip.get_notes") return { notes: [pre], rev: "r1" };
      if (method === "clip.add_notes")
        return { changed: true, added: 0, track_index: 1, clip_slot_index: 2 };
      throw new Error(`unexpected bridge method: ${method}`);
    });
    const ctx = createToolContext(bridge(call as BridgeClient["call"]));
    const r = await clipWriteNotationTool.handler(
      {
        track_index: 1,
        clip_slot_index: 2,
        notation: "1|1 C3 1/4 v100",
        beats_per_bar: 4,
        beats_per_whole_note: 4,
        default_velocity: 100,
      },
      ctx,
    );
    if ("status" in r) throw new Error("unexpected running job");
    expect(r.verified).toBe(false);
    expect(r.diff).not.toBeNull();
    // Both the before and after read-backs ran.
    expect(call.mock.calls.filter((c) => c[0] === "clip.get_notes")).toHaveLength(2);
  });

  it("rejects empty notation at validation without calling the bridge", () => {
    const call = vi.fn();
    expect(
      clipWriteNotationTool.input.safeParse({ track_index: 0, clip_slot_index: 0, notation: "" })
        .success,
    ).toBe(false);
    expect(call).not.toHaveBeenCalled();
  });

  it("surfaces a bridge error from clip.add_notes", async () => {
    const call = vi.fn(async (method: string) => {
      if (method === "clip.add_notes") throw new Error("bridge offline");
      return { notes: [] };
    });
    const ctx = createToolContext(bridge(call as BridgeClient["call"]));
    await expect(
      clipWriteNotationTool.handler(
        {
          track_index: 0,
          clip_slot_index: 0,
          notation: "1|1 C3 1/4 v100",
          beats_per_bar: 4,
          beats_per_whole_note: 4,
          default_velocity: 100,
        },
        ctx,
      ),
    ).rejects.toThrow(/bridge offline/);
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

  it("surfaces a bridge error from clip.get_notes", async () => {
    const call = vi.fn(async () => {
      throw new Error("clip not found");
    });
    const ctx = createToolContext(bridge(call as BridgeClient["call"]));
    await expect(
      clipReadNotationTool.handler(
        { track_index: 9, clip_slot_index: 9, beats_per_bar: 4, beats_per_whole_note: 4 },
        ctx,
      ),
    ).rejects.toThrow(/clip not found/);
  });

  it("annotations mark it as read-only", () => {
    expect(clipReadNotationTool.annotations).toEqual({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
    });
  });
});
