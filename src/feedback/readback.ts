/**
 * Read-after-write verification for note mutations (PLAN.md §2, §7).
 *
 * The creator/notation/transform tools append notes via `clip.add_notes` and
 * then must confirm the write actually landed before claiming `verified:true`.
 * `verifyNotesWritten` performs that single extra read (`clip.get_notes`) and
 * checks every intended note is present in the clip's observed state.
 *
 * It is intentionally a containment check (not a full diff): a note counts as
 * present when the clip holds a note with the same pitch at the same start
 * (rounded to sub-beat precision). If the read-back is unavailable or fails,
 * the result is `verified:false` with an explanatory diff — never a silent pass.
 */

import { z } from "zod";

import { type GenNote, genNoteSchema } from "../generators/types.js";
import type { BridgeClient } from "../server/context.js";
import type { VerifyResult } from "./verify.js";

const getNotesBridgeResult = z.object({
  notes: z.array(genNoteSchema),
  rev: z.union([z.string(), z.number()]).optional(),
});

/** Stable identity for a note: pitch + start quantized to avoid float noise. */
function noteKey(n: { pitch: number; start: number }): string {
  return `${n.pitch}@${Math.round(n.start * 1e6)}`;
}

/**
 * Reads the target clip back and verifies every note in `expected` is present.
 * Returns a `VerifyResult`: `ok:true, diff:null` when all are found, otherwise
 * `ok:false` with a diff carrying the expected/observed counts (or an
 * `unavailable` marker when the read itself failed).
 */
export async function verifyNotesWritten(
  bridge: BridgeClient,
  loc: { track_index: number; clip_slot_index: number },
  expected: readonly GenNote[],
): Promise<VerifyResult> {
  let actual: GenNote[];
  try {
    const raw = await bridge.call("clip.get_notes", {
      track_index: loc.track_index,
      clip_slot_index: loc.clip_slot_index,
    });
    actual = getNotesBridgeResult.parse(raw).notes;
  } catch {
    return {
      ok: false,
      diff: { field: "readback", intent: "notes present", actual: "unavailable" },
    };
  }

  const present = new Set(actual.map(noteKey));
  let missing = 0;
  for (const n of expected) {
    if (!present.has(noteKey(n))) missing += 1;
  }
  if (missing === 0) return { ok: true, diff: null };
  return {
    ok: false,
    diff: { field: "notes", intent: expected.length, actual: expected.length - missing },
  };
}
