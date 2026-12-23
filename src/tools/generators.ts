/**
 * MCP tools for the note generators (Cycle C — Creative).
 *
 * Creator tools (`gen_euclid`, `gen_progression`, `gen_voiceled_melody`,
 * `gen_walking_bass`) compute notes with the pure functions in
 * `src/generators/` and WRITE them to a target clip via the existing
 * `clip.add_notes` bridge path, returning the generated notes as well.
 *
 * `transform_notes` reads notes (inline or from a clip via `clip.get_notes`),
 * applies a pure transform, RETURNS the result and — only when the caller names
 * a target clip — writes them there (never mutating in place).
 */

import { z } from "zod";

import { snapshotClipNotes, verifyNotesPresent, verifyNotesWritten } from "../feedback/readback.js";
import {
  type GenNote,
  chordProgression,
  euclid,
  resolveProgressionTokens,
  transformNotes,
  voiceLedMelody,
  walkingBass,
} from "../generators/index.js";
import { genNoteSchema } from "../generators/types.js";
import type { ToolContext } from "../server/context.js";
import { defineTool } from "../server/define-tool.js";
import {
  type RunningJob,
  asRunningJob,
  callGuarded,
  concurrencyOutputShape,
  guardArgsShape,
  pickConcurrency,
  runningJobSchema,
} from "../server/guarded.js";

// ----- generation budget -----------------------------------------------------
// Hard upper bounds enforced at validation so an oversized request is rejected
// before any synchronous allocation/build (and before the bridge frame limit or
// edit gate would even be reached). Caps are generous for real musical use.

/** Max steps in a Euclidean cycle. */
const MAX_EUCLID_STEPS = 64;
/** Max beats a single chord may occupy. */
const MAX_BEATS_PER_CHORD = 64;
/** Max melody notes generated per chord. */
const MAX_NOTES_PER_CHORD = 64;
/** Max total note events a single progression-driven generator may emit. */
const MAX_GENERATED_EVENTS = 1024;

/**
 * Counts the chords a progression resolves to, or `null` when the pattern is
 * invalid (the handler then surfaces the real parse error, not a budget error).
 */
function chordCountOrNull(progression: string): number | null {
  try {
    return resolveProgressionTokens(progression).length;
  } catch {
    return null;
  }
}

// ----- shared shapes ---------------------------------------------------------

const diffSchema = z
  .object({
    field: z.string(),
    intent: z.unknown(),
    actual: z.unknown(),
    tolerance: z.number().optional(),
  })
  .nullable();

const clipTargetShape = {
  track_index: z.number().int().nonnegative(),
  clip_slot_index: z.number().int().nonnegative(),
} as const;

const addNotesBridgeResult = z.object({
  changed: z.literal(true),
  added: z.number().int().nonnegative(),
  track_index: z.number().int().nonnegative(),
  clip_slot_index: z.number().int().nonnegative(),
});

/** Picks only the fields the `clip.add_notes` bridge path accepts. */
function toBridgeNotes(notes: readonly GenNote[]): Array<Record<string, unknown>> {
  return notes.map((n) => {
    const out: Record<string, unknown> = {
      pitch: n.pitch,
      start: n.start,
      duration: n.duration,
    };
    if (n.velocity !== undefined) out.velocity = n.velocity;
    if (n.mute !== undefined) out.mute = n.mute;
    return out;
  });
}

const creatorResultSchema = z.object({
  ok: z.literal(true),
  verified: z.boolean(),
  changed: z.literal(true),
  added: z.number().int().nonnegative(),
  track_index: z.number().int().nonnegative(),
  clip_slot_index: z.number().int().nonnegative(),
  notes: z.array(genNoteSchema),
  diff: diffSchema,
  ...concurrencyOutputShape,
});

const creatorOutputSchema = z.union([creatorResultSchema, runningJobSchema]);

type GuardInput = { expectedRev?: string; operationId?: string };

/**
 * Writes generated notes to `{track_index, clip_slot_index}` via the guarded
 * `clip.add_notes` path and shapes the `{ok,verified,notes,diff,...}` result
 * (or passes through a running-job envelope).
 */
async function writeGeneratedNotes(
  input: { track_index: number; clip_slot_index: number } & GuardInput,
  ctx: ToolContext,
  notes: GenNote[],
): Promise<z.infer<typeof creatorOutputSchema>> {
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
      notes: toBridgeNotes(notes),
    },
    input,
  );
  const running = asRunningJob(raw);
  if (running) return running;
  const parsed = addNotesBridgeResult.parse(raw);
  const concurrency = pickConcurrency(raw);
  const loc = { track_index: parsed.track_index, clip_slot_index: parsed.clip_slot_index };
  // Verify by diffing the clip's notes before/after and confirming the intended
  // notes were actually ADDED (PLAN.md §2): `added` alone is the bridge's own
  // claim, and mere presence would be masked by a pre-existing identical note.
  // On a REPLAYED idempotent op the bridge did NOT append again, so the delta is
  // empty by design — verify by PRESENCE instead (the original notes are there).
  const v = concurrency.replayed
    ? await verifyNotesPresent(ctx.bridge, loc, notes)
    : await verifyNotesWritten(ctx.bridge, loc, notes, before);
  return {
    ok: true as const,
    verified: v.ok,
    ...parsed,
    notes,
    diff: v.diff,
    ...concurrency,
  };
}

// ----- gen_euclid ------------------------------------------------------------

const genEuclidInput = z
  .object({
    ...clipTargetShape,
    steps: z
      .number()
      .int()
      .positive()
      .max(MAX_EUCLID_STEPS)
      .describe(`Total steps in the cycle (e.g. 16), 1..${MAX_EUCLID_STEPS}.`),
    pulses: z.number().int().min(1).max(MAX_EUCLID_STEPS).describe("Number of onsets, 1..steps."),
    rotation: z.number().int().default(0).describe("Rotate the pattern left by N steps."),
    step_beats: z
      .number()
      .positive()
      .max(MAX_BEATS_PER_CHORD)
      .default(0.25)
      .describe("Length of one step in beats (0.25 = 16th)."),
    pitch: z
      .number()
      .int()
      .min(0)
      .max(127)
      .default(36)
      .describe("MIDI pitch for each onset (36 = C1 kick)."),
    duration: z
      .number()
      .positive()
      .max(MAX_BEATS_PER_CHORD)
      .optional()
      .describe("Note length in beats; defaults to step_beats."),
    velocity: z.number().int().min(0).max(127).default(100),
    ...guardArgsShape,
  })
  .superRefine((val, ctx) => {
    if (val.pulses > val.steps) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `pulses (${val.pulses}) must be <= steps (${val.steps}).`,
      });
    }
  });

export const genEuclidTool = defineTool({
  name: "gen_euclid",
  description:
    "Generate a Euclidean rhythm (Bjorklund) and write it as notes into a target session clip via clip.add_notes. Use for evenly-distributed drum/percussion patterns. NOT idempotent: repeated calls append notes; returns the generated notes and an added-count verification diff.",
  input: genEuclidInput,
  output: creatorOutputSchema,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  handler: async (input, ctx) => {
    const onsets = euclid(input.steps, input.pulses, input.rotation);
    const dur = input.duration ?? input.step_beats;
    const notes: GenNote[] = onsets.map((i) => ({
      pitch: input.pitch,
      start: i * input.step_beats,
      duration: dur,
      velocity: input.velocity,
    }));
    return writeGeneratedNotes(input, ctx, notes);
  },
});

// ----- gen_progression -------------------------------------------------------

const keyField = z
  .string()
  .min(1)
  .describe("Musical key, e.g. 'C major', 'A minor', 'F# dorian', 'Am'.");
const progressionField = z
  .string()
  .min(1)
  .describe(
    "Genre name from the starter table (e.g. 'pop', 'jazz', 'edm') OR a roman-numeral pattern like 'I-V-vi-IV'.",
  );

const genProgressionInput = z
  .object({
    ...clipTargetShape,
    key: keyField,
    progression: progressionField,
    beats_per_chord: z.number().positive().max(MAX_BEATS_PER_CHORD).default(4),
    octave: z
      .number()
      .int()
      .min(-2)
      .max(8)
      .default(3)
      .describe("Octave for chord roots (C3 = 60)."),
    velocity: z.number().int().min(0).max(127).default(100),
    ...guardArgsShape,
  })
  .superRefine((val, ctx) => {
    const chords = chordCountOrNull(val.progression);
    // Each chord is a triad or seventh → at most 4 notes.
    if (chords !== null && chords * 4 > MAX_GENERATED_EVENTS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `progression too large: ~${chords * 4} notes exceeds the ${MAX_GENERATED_EVENTS}-event budget.`,
      });
    }
  });

export const genProgressionTool = defineTool({
  name: "gen_progression",
  description:
    "Generate a diatonic chord progression (block chords) for a key + genre/pattern and write it into a target session clip via clip.add_notes. Use to lay down harmony. NOT idempotent: repeated calls append notes; returns the generated notes and an added-count verification diff.",
  input: genProgressionInput,
  output: creatorOutputSchema,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  handler: async (input, ctx) => {
    const chords = chordProgression(input.key, input.progression, { octave: input.octave });
    const notes: GenNote[] = [];
    chords.forEach((chord, c) => {
      for (const pitch of chord.pitches) {
        notes.push({
          pitch,
          start: c * input.beats_per_chord,
          duration: input.beats_per_chord,
          velocity: input.velocity,
        });
      }
    });
    return writeGeneratedNotes(input, ctx, notes);
  },
});

// ----- gen_voiceled_melody ---------------------------------------------------

const genVoiceledMelodyInput = z
  .object({
    ...clipTargetShape,
    key: keyField,
    progression: progressionField,
    beats_per_chord: z.number().positive().max(MAX_BEATS_PER_CHORD).default(4),
    notes_per_chord: z.number().int().min(1).max(MAX_NOTES_PER_CHORD).default(2),
    register: z.number().int().default(12).describe("Semitone offset above the chord tones."),
    octave: z.number().int().min(-2).max(8).default(3),
    seed: z.number().int().default(1).describe("Deterministic seed for tie-breaking."),
    ...guardArgsShape,
  })
  .superRefine((val, ctx) => {
    const chords = chordCountOrNull(val.progression);
    if (chords !== null && chords * val.notes_per_chord > MAX_GENERATED_EVENTS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `melody too large: ${chords * val.notes_per_chord} notes exceeds the ${MAX_GENERATED_EVENTS}-event budget.`,
      });
    }
  });

export const genVoiceledMelodyTool = defineTool({
  name: "gen_voiceled_melody",
  description:
    "Generate a voice-led melody over a key + progression (nearest-tone motion) and write it into a target session clip via clip.add_notes. Deterministic for a given seed. NOT idempotent: repeated calls append notes; returns the generated notes and an added-count verification diff.",
  input: genVoiceledMelodyInput,
  output: creatorOutputSchema,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  handler: async (input, ctx) => {
    const chords = chordProgression(input.key, input.progression, { octave: input.octave });
    const notes = voiceLedMelody(chords, {
      beatsPerChord: input.beats_per_chord,
      notesPerChord: input.notes_per_chord,
      register: input.register,
      seed: input.seed,
    });
    return writeGeneratedNotes(input, ctx, notes);
  },
});

// ----- gen_walking_bass ------------------------------------------------------

const genWalkingBassInput = z
  .object({
    ...clipTargetShape,
    key: keyField,
    progression: progressionField,
    beats_per_chord: z.number().positive().max(MAX_BEATS_PER_CHORD).default(4),
    octave: z.number().int().min(-2).max(8).default(1).describe("Bass register octave (C3 = 60)."),
    seed: z.number().int().default(2),
    ...guardArgsShape,
  })
  .superRefine((val, ctx) => {
    const chords = chordCountOrNull(val.progression);
    // One bass note per whole beat the chord occupies (ceil of the span).
    const notesPerChord = Math.max(1, Math.ceil(val.beats_per_chord));
    if (chords !== null && chords * notesPerChord > MAX_GENERATED_EVENTS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `bass line too large: ${chords * notesPerChord} notes exceeds the ${MAX_GENERATED_EVENTS}-event budget.`,
      });
    }
  });

export const genWalkingBassTool = defineTool({
  name: "gen_walking_bass",
  description:
    "Generate a walking bass line over a key + progression (root, chord tones, chromatic approach into the next root) and write it into a target session clip via clip.add_notes. Deterministic for a given seed. NOT idempotent: repeated calls append notes; returns the generated notes and an added-count verification diff.",
  input: genWalkingBassInput,
  output: creatorOutputSchema,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  handler: async (input, ctx) => {
    const chords = chordProgression(input.key, input.progression);
    const notes = walkingBass(chords, {
      beatsPerChord: input.beats_per_chord,
      octave: input.octave,
      seed: input.seed,
    });
    return writeGeneratedNotes(input, ctx, notes);
  },
});

// ----- transform_notes -------------------------------------------------------

const getNotesBridgeResult = z.object({
  notes: z.array(genNoteSchema),
  rev: z.union([z.string(), z.number()]).optional(),
});

const transformOpEnum = z.enum([
  "transpose",
  "invert",
  "retrograde",
  "augment",
  "diminish",
  "to_scale",
  "humanize",
]);

/** True when a clip-sourced transform would write its result back onto its own source clip. */
function targetsSourceClip(v: {
  source_track_index?: number;
  source_clip_slot_index?: number;
  target_track_index?: number;
  target_clip_slot_index?: number;
}): boolean {
  const hasClip = v.source_track_index !== undefined && v.source_clip_slot_index !== undefined;
  const fullTarget = v.target_track_index !== undefined && v.target_clip_slot_index !== undefined;
  return (
    hasClip &&
    fullTarget &&
    v.target_track_index === v.source_track_index &&
    v.target_clip_slot_index === v.source_clip_slot_index
  );
}

const transformNotesInput = z
  .object({
    op: transformOpEnum,
    // Source: inline notes OR a clip to read via clip.get_notes.
    notes: z.array(genNoteSchema).min(1).optional().describe("Inline source notes."),
    source_track_index: z.number().int().nonnegative().optional(),
    source_clip_slot_index: z.number().int().nonnegative().optional(),
    // Transform options (op-specific; all optional).
    semitones: z.number().optional().describe("transpose: signed semitones."),
    pivot: z.number().optional().describe("invert: axis pitch (defaults to first note)."),
    factor: z.number().positive().optional().describe("augment/diminish: time scaling factor."),
    root: z
      .union([z.string(), z.number()])
      .optional()
      .describe("to_scale: root note name or pitch class."),
    scale: z.string().optional().describe("to_scale: scale name (default 'major')."),
    seed: z.number().int().optional().describe("humanize: deterministic seed."),
    timing: z.number().nonnegative().optional().describe("humanize: max start jitter in beats."),
    velocity: z.number().nonnegative().optional().describe("humanize: max velocity jitter."),
    // Optional write-back target (never mutates the source in place).
    target_track_index: z.number().int().nonnegative().optional(),
    target_clip_slot_index: z.number().int().nonnegative().optional(),
    ...guardArgsShape,
  })
  .superRefine((val, ctx) => {
    const hasInline = val.notes !== undefined;
    const hasClip =
      val.source_track_index !== undefined && val.source_clip_slot_index !== undefined;
    if (hasInline === hasClip) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "provide exactly one source: inline `notes`, OR both `source_track_index` and `source_clip_slot_index`.",
      });
    }
    const hasTarget =
      val.target_track_index !== undefined || val.target_clip_slot_index !== undefined;
    const fullTarget =
      val.target_track_index !== undefined && val.target_clip_slot_index !== undefined;
    if (hasTarget && !fullTarget) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "to write back, provide both `target_track_index` and `target_clip_slot_index`.",
      });
    }
    // The write-back APPENDS; a target equal to the clip source would mutate the
    // source and break the "source unchanged" promise. Reject it outright (an
    // expectedRev match does NOT make this safe — append is not in-place edit).
    if (targetsSourceClip(val)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "target clip must differ from the source clip: writing back to the source would append onto it. Choose a different target_track_index/target_clip_slot_index.",
      });
    }
  });

const transformReadResult = z.object({
  ok: z.literal(true),
  verified: z.literal(true),
  op: transformOpEnum,
  wrote: z.literal(false),
  count: z.number().int().nonnegative(),
  notes: z.array(genNoteSchema),
  source_rev: z.string().optional(),
});

const transformWriteResult = z.object({
  ok: z.literal(true),
  verified: z.boolean(),
  op: transformOpEnum,
  wrote: z.literal(true),
  added: z.number().int().nonnegative(),
  track_index: z.number().int().nonnegative(),
  clip_slot_index: z.number().int().nonnegative(),
  count: z.number().int().nonnegative(),
  notes: z.array(genNoteSchema),
  diff: diffSchema,
  source_rev: z.string().optional(),
  ...concurrencyOutputShape,
});

const transformNotesOutput = z.union([transformReadResult, transformWriteResult, runningJobSchema]);

/**
 * Writes the transformed notes to a caller-named target clip (guarded append)
 * and shapes the write result, verifying by read-back. Kept separate from the
 * handler so the return-only path stays simple.
 */
async function writeTransformBack(
  ctx: ToolContext,
  guard: GuardInput,
  op: z.infer<typeof transformOpEnum>,
  target: { track_index: number; clip_slot_index: number },
  transformed: GenNote[],
  sourceRev: string | undefined,
): Promise<z.infer<typeof transformWriteResult> | RunningJob> {
  // Snapshot the target BEFORE the append so verification can diff the delta.
  const before = await snapshotClipNotes(ctx.bridge, {
    track_index: target.track_index,
    clip_slot_index: target.clip_slot_index,
  });
  const raw = await callGuarded(
    ctx.bridge,
    "clip.add_notes",
    {
      track_index: target.track_index,
      clip_slot_index: target.clip_slot_index,
      notes: toBridgeNotes(transformed),
    },
    guard,
  );
  const running = asRunningJob(raw);
  if (running) return running;
  const parsed = addNotesBridgeResult.parse(raw);
  const concurrency = pickConcurrency(raw);
  const loc = { track_index: parsed.track_index, clip_slot_index: parsed.clip_slot_index };
  // Verify by diffing the target clip's notes before/after (PLAN.md §2), not
  // from the bridge's self-reported `added` count. A REPLAYED idempotent op did
  // not append again (empty delta by design) → verify by PRESENCE instead.
  const v = concurrency.replayed
    ? await verifyNotesPresent(ctx.bridge, loc, transformed)
    : await verifyNotesWritten(ctx.bridge, loc, transformed, before);
  return {
    ok: true as const,
    verified: v.ok,
    op,
    wrote: true as const,
    added: parsed.added,
    track_index: parsed.track_index,
    clip_slot_index: parsed.clip_slot_index,
    count: transformed.length,
    notes: transformed,
    diff: v.diff,
    ...(sourceRev !== undefined ? { source_rev: sourceRev } : {}),
    ...concurrency,
  };
}

export const transformNotesTool = defineTool({
  name: "transform_notes",
  description:
    "Apply a musical transform (transpose, invert, retrograde, augment, diminish, to_scale, humanize) to inline notes or to the notes read from a source clip (clip.get_notes), and RETURN the result. Read-only by default; if target_track_index/target_clip_slot_index are given it also writes the result there via clip.add_notes (never mutates the source in place). Deterministic.",
  input: transformNotesInput,
  output: transformNotesOutput,
  // Conservative: this tool CAN write (append) to a target clip, so it is not
  // read-only nor idempotent for all inputs. The return-only path is still safe.
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  handler: async (input, ctx) => {
    // 1) Resolve source notes.
    let sourceNotes: GenNote[];
    let sourceRev: string | undefined;
    if (input.notes !== undefined) {
      sourceNotes = input.notes;
    } else {
      const raw = await ctx.bridge.call("clip.get_notes", {
        track_index: input.source_track_index,
        clip_slot_index: input.source_clip_slot_index,
      });
      const parsed = getNotesBridgeResult.parse(raw);
      sourceNotes = parsed.notes;
      sourceRev = parsed.rev !== undefined ? String(parsed.rev) : undefined;
    }

    // 2) Apply the pure transform.
    const transformed = transformNotes(sourceNotes, input.op, {
      semitones: input.semitones,
      pivot: input.pivot,
      factor: input.factor,
      root: input.root,
      scale: input.scale,
      seed: input.seed,
      timing: input.timing,
      velocity: input.velocity,
    });

    // 3) Optional write-back to a caller-named target.
    if (input.target_track_index !== undefined && input.target_clip_slot_index !== undefined) {
      return writeTransformBack(
        ctx,
        input,
        input.op,
        { track_index: input.target_track_index, clip_slot_index: input.target_clip_slot_index },
        transformed,
        sourceRev,
      );
    }

    // Return-only path.
    return {
      ok: true as const,
      verified: true as const,
      op: input.op,
      wrote: false as const,
      count: transformed.length,
      notes: transformed,
      ...(sourceRev !== undefined ? { source_rev: sourceRev } : {}),
    };
  },
});
