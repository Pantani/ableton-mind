/**
 * Read-after-write verification for note mutations (PLAN.md §2, §7).
 *
 * The creator/notation/transform tools APPEND notes via `clip.add_notes` and
 * then must confirm the addition actually landed before claiming
 * `verified:true`. Mere presence is not enough: a pre-existing note at the same
 * pitch/start would make a failed or partial append look verified. So
 * `verifyNotesWritten` verifies the DELTA — it compares a snapshot taken BEFORE
 * the write with a snapshot read AFTER, and confirms the notes that appeared
 * (after − before, as a multiset) contain every intended note with matching
 * fields (pitch, start, duration, velocity) and that the count grew by exactly
 * the expected number.
 *
 * Either read failing (the bridge's `clip.get_notes` now raises on read error)
 * yields `verified:false` with an `unavailable` diff — never a silent pass.
 */

import { z } from "zod";

import { type GenNote, genNoteSchema } from "../generators/types.js";
import type { BridgeClient } from "../server/context.js";
import type { VerifyResult } from "./verify.js";

const getNotesBridgeResult = z.object({
  notes: z.array(genNoteSchema),
  rev: z.union([z.string(), z.number()]).optional(),
});

/**
 * Full-field identity for a note: pitch + start + duration + velocity + mute,
 * with the floats quantized so round-trip noise through Live never splits a
 * match. Velocity and mute are part of the key (so a wrong-velocity or
 * wrong-mute write is NOT verified). An omitted velocity/mute on the intended
 * side collapses to the BRIDGE DEFAULT it will actually be stored with — 100 for
 * velocity, unmuted (false) for mute — so a write that omits the field still
 * matches the read-back, which always carries the default (see
 * `clip._serialize_note`). Explicit values compare exactly.
 */
function fieldKey(n: GenNote): string {
  const q = (x: number) => Math.round(x * 1e6);
  const vel = String(Math.round(n.velocity ?? 100));
  const mute = (n.mute ?? false) ? "1" : "0";
  return `${n.pitch}@${q(n.start)}:d${q(n.duration)}:v${vel}:m${mute}`;
}

/** Builds a multiset (key → count) over notes. */
function toCounts(notes: readonly GenNote[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const n of notes) {
    const k = fieldKey(n);
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return m;
}

function unavailable(reason: string): VerifyResult {
  return { ok: false, diff: { field: "readback", intent: "added notes verified", actual: reason } };
}

/**
 * Reads a clip's notes, returning `null` when the read is unavailable (the
 * bridge raised). Callers snapshot the target clip with this BEFORE a write so
 * `verifyNotesWritten` can diff the result.
 */
export async function snapshotClipNotes(
  bridge: BridgeClient,
  loc: { track_index: number; clip_slot_index: number },
): Promise<GenNote[] | null> {
  try {
    const raw = await bridge.call("clip.get_notes", {
      track_index: loc.track_index,
      clip_slot_index: loc.clip_slot_index,
    });
    return getNotesBridgeResult.parse(raw).notes;
  } catch {
    return null;
  }
}

/**
 * Verifies the DELTA introduced by a note append (PLAN.md §2), not mere
 * presence. `before` is the clip's notes snapshotted (via `snapshotClipNotes`)
 * BEFORE the write — `null` when that read failed. This function reads the clip
 * AFTER, computes the multiset of notes that appeared (after − before), and
 * returns `ok:true` only when that added set contains every `expected` note
 * (matching pitch/start/duration/velocity) AND the total note count grew by
 * exactly `expected.length`. Any read failure → `ok:false` with an
 * `unavailable` diff.
 */
export async function verifyNotesWritten(
  bridge: BridgeClient,
  loc: { track_index: number; clip_slot_index: number },
  expected: readonly GenNote[],
  before: readonly GenNote[] | null,
): Promise<VerifyResult> {
  if (before === null) return unavailable("before-read unavailable");
  const after = await snapshotClipNotes(bridge, loc);
  if (after === null) return unavailable("after-read unavailable");

  // Multiset delta: notes present in `after` beyond what `before` already held.
  const budget = toCounts(before);
  const added = new Map<string, number>();
  for (const n of after) {
    const k = fieldKey(n);
    const b = budget.get(k) ?? 0;
    if (b > 0) budget.set(k, b - 1);
    else added.set(k, (added.get(k) ?? 0) + 1);
  }

  // Every intended note must be accounted for in the added multiset.
  let matched = 0;
  for (const e of expected) {
    const k = fieldKey(e);
    const r = added.get(k) ?? 0;
    if (r > 0) {
      added.set(k, r - 1);
      matched += 1;
    }
  }

  const countDelta = after.length - before.length;
  if (matched === expected.length && countDelta === expected.length) {
    return { ok: true, diff: null };
  }
  return { ok: false, diff: { field: "notes", intent: expected.length, actual: matched } };
}

/**
 * Verifies that every intended note is PRESENT in the clip's current state
 * (as a multiset subset). This is the verification for a REPLAYED idempotent
 * append: the bridge returned its stored receipt WITHOUT appending again (see
 * `bridge._replay_or_conflict`), so the before/after delta is empty and a
 * `verifyNotesWritten` would falsely report missing notes. Because nothing was
 * added by this (replayed) call, the count is NOT required to have grown — only
 * that the originally-appended notes are still there. A read failure yields an
 * `unavailable` diff (never a silent pass).
 */
export async function verifyNotesPresent(
  bridge: BridgeClient,
  loc: { track_index: number; clip_slot_index: number },
  expected: readonly GenNote[],
): Promise<VerifyResult> {
  const after = await snapshotClipNotes(bridge, loc);
  if (after === null) return unavailable("read unavailable");

  const have = toCounts(after);
  let matched = 0;
  for (const e of expected) {
    const k = fieldKey(e);
    const r = have.get(k) ?? 0;
    if (r > 0) {
      have.set(k, r - 1);
      matched += 1;
    }
  }
  if (matched === expected.length) return { ok: true, diff: null };
  return {
    ok: false,
    diff: { field: "notes", intent: expected.length, actual: matched },
  };
}
