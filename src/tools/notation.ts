/**
 * MCP tools for the compact clip notation DSL (Cycle C — Creative).
 *
 * `clip_write_notation` parses the DSL and writes notes via `clip.add_notes`.
 * `clip_read_notation` reads notes via `clip.get_notes` and renders them back
 * to the DSL. Together they are a token-efficient alternative to JSON note
 * arrays — `clip_add_notes` stays as-is.
 */

import { z } from "zod";

import { snapshotClipNotes, verifyNotesPresent, verifyNotesWritten } from "../feedback/readback.js";
import { genNoteSchema } from "../generators/types.js";
import { parseNotation, renderNotation } from "../notation/clip-notation.js";
import { defineTool } from "../server/define-tool.js";
import {
  asRunningJob,
  callGuarded,
  concurrencyOutputShape,
  guardArgsShape,
  pickConcurrency,
  runningJobSchema,
} from "../server/guarded.js";

const diffSchema = z
  .object({
    field: z.string(),
    intent: z.unknown(),
    actual: z.unknown(),
    tolerance: z.number().optional(),
  })
  .nullable();

const notationOptionShape = {
  beats_per_bar: z.number().positive().default(4).describe("Beats per bar for POSITION math."),
  beats_per_whole_note: z
    .number()
    .positive()
    .default(4)
    .describe("Beats in a whole note for DURATION fractions."),
} as const;

// ----- clip_write_notation ---------------------------------------------------

const clipWriteNotationInput = z.object({
  track_index: z.number().int().nonnegative(),
  clip_slot_index: z.number().int().nonnegative(),
  notation: z
    .string()
    .min(1)
    .describe("Compact notation, e.g. '1|1 C3 1/4 v100; 1|3 E3; 2|1 G3 1/2'."),
  ...notationOptionShape,
  default_velocity: z.number().int().min(0).max(127).default(100),
  ...guardArgsShape,
});

const clipWriteNotationResult = z.object({
  ok: z.literal(true),
  verified: z.boolean(),
  changed: z.literal(true),
  added: z.number().int().nonnegative(),
  parsed: z.number().int().nonnegative(),
  track_index: z.number().int().nonnegative(),
  clip_slot_index: z.number().int().nonnegative(),
  notes: z.array(genNoteSchema),
  diff: diffSchema,
  ...concurrencyOutputShape,
});

const clipWriteNotationOutput = z.union([clipWriteNotationResult, runningJobSchema]);

export const clipWriteNotationTool = defineTool({
  name: "clip_write_notation",
  description:
    "Parse compact clip notation (a token-efficient note DSL) and write the notes into a target session clip via clip.add_notes. Use to lay down notes with less text than JSON. NOT idempotent: repeated calls append notes; returns parsed/added counts and an added-count verification diff.",
  input: clipWriteNotationInput,
  output: clipWriteNotationOutput,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  handler: async (input, ctx) => {
    const notes = parseNotation(input.notation, {
      beatsPerBar: input.beats_per_bar,
      beatsPerWholeNote: input.beats_per_whole_note,
      defaultVelocity: input.default_velocity,
    });
    if (notes.length === 0) {
      throw new Error("notation parsed to zero notes; nothing to write");
    }
    const bridgeNotes = notes.map((n) => {
      const out: Record<string, unknown> = { pitch: n.pitch, start: n.start, duration: n.duration };
      if (n.velocity !== undefined) out.velocity = n.velocity;
      if (n.mute !== undefined) out.mute = n.mute;
      return out;
    });
    // Snapshot the clip BEFORE the append so verification can diff the delta.
    const before = await snapshotClipNotes(ctx.bridge, {
      track_index: input.track_index,
      clip_slot_index: input.clip_slot_index,
    });
    const raw = await callGuarded(
      ctx.bridge,
      "clip.add_notes",
      {
        track_index: input.track_index,
        clip_slot_index: input.clip_slot_index,
        notes: bridgeNotes,
      },
      input,
    );
    const running = asRunningJob(raw);
    if (running) return running;
    const parsed = z
      .object({
        changed: z.literal(true),
        added: z.number().int().nonnegative(),
        track_index: z.number().int().nonnegative(),
        clip_slot_index: z.number().int().nonnegative(),
      })
      .parse(raw);
    const concurrency = pickConcurrency(raw);
    const loc = { track_index: parsed.track_index, clip_slot_index: parsed.clip_slot_index };
    // Verify by diffing the clip's notes before/after (PLAN.md §2), not from the
    // bridge's self-reported `added` count — a pre-existing identical note must
    // not make a failed append look verified. A REPLAYED idempotent op did not
    // append again (empty delta by design) → verify by PRESENCE instead.
    const v = concurrency.replayed
      ? await verifyNotesPresent(ctx.bridge, loc, notes)
      : await verifyNotesWritten(ctx.bridge, loc, notes, before);
    return {
      ok: true as const,
      verified: v.ok,
      changed: true as const,
      added: parsed.added,
      parsed: notes.length,
      track_index: parsed.track_index,
      clip_slot_index: parsed.clip_slot_index,
      notes,
      diff: v.diff,
      ...concurrency,
    };
  },
});

// ----- clip_read_notation ----------------------------------------------------

const clipReadNotationInput = z.object({
  track_index: z.number().int().nonnegative(),
  clip_slot_index: z.number().int().nonnegative(),
  ...notationOptionShape,
});

const clipReadNotationOutput = z.object({
  ok: z.literal(true),
  verified: z.literal(true),
  notation: z.string(),
  notes: z.array(genNoteSchema),
  count: z.number().int().nonnegative(),
  rev: z.string().optional(),
  track_index: z.number().int().nonnegative(),
  clip_slot_index: z.number().int().nonnegative(),
});

const getNotesBridgeResult = z.object({
  notes: z.array(genNoteSchema),
  rev: z.union([z.string(), z.number()]).optional(),
});

export const clipReadNotationTool = defineTool({
  name: "clip_read_notation",
  description:
    "Read a session clip's notes via clip.get_notes and render them as compact clip notation text. Read-only. Use to inspect or round-trip a clip's MIDI content compactly; returns the notation string, the raw notes, a count, and the clip rev.",
  input: clipReadNotationInput,
  output: clipReadNotationOutput,
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  handler: async (input, ctx) => {
    const raw = await ctx.bridge.call("clip.get_notes", {
      track_index: input.track_index,
      clip_slot_index: input.clip_slot_index,
    });
    const parsed = getNotesBridgeResult.parse(raw);
    const notation = renderNotation(parsed.notes, {
      beatsPerBar: input.beats_per_bar,
      beatsPerWholeNote: input.beats_per_whole_note,
    });
    return {
      ok: true as const,
      verified: true as const,
      notation,
      notes: parsed.notes,
      count: parsed.notes.length,
      ...(parsed.rev !== undefined ? { rev: String(parsed.rev) } : {}),
      track_index: input.track_index,
      clip_slot_index: input.clip_slot_index,
    };
  },
});
