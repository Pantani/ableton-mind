/**
 * Shared note shape for the pure generators (Cycle C).
 *
 * Matches the canonical MIDI note fields defined in ADR-0003 and accepted by
 * the `clip.add_notes` bridge path (see `src/tools/clip.ts`). Generators are
 * pure: they only ever produce or transform these objects, never perform I/O.
 */

import { z } from "zod";

/** A single MIDI note in clip-local beats. */
export interface GenNote {
  /** MIDI pitch 0..127. */
  pitch: number;
  /** Beats from clip start (>= 0). */
  start: number;
  /** Length in beats (> 0). */
  duration: number;
  /** MIDI velocity 0..127. */
  velocity?: number;
  /** Muted flag. */
  mute?: boolean;
  /** Probability 0..1 (optional; preserved by reads, ignored on write). */
  probability?: number;
}

/**
 * Zod schema for a generated/parsed note. Kept permissive on the optional
 * fields so reads from the bridge (`clip.get_notes`) and inline caller input
 * both validate.
 */
export const genNoteSchema = z.object({
  pitch: z.number().int().min(0).max(127),
  start: z.number().nonnegative(),
  duration: z.number().positive(),
  velocity: z.number().int().min(0).max(127).optional(),
  mute: z.boolean().optional(),
  probability: z.number().min(0).max(1).optional(),
});

/** Clamp a pitch into the valid MIDI range as an integer. */
export function clampPitch(pitch: number): number {
  return Math.max(0, Math.min(127, Math.round(pitch)));
}

/** Clamp a velocity into the valid MIDI range as an integer. */
export function clampVelocity(velocity: number): number {
  return Math.max(0, Math.min(127, Math.round(velocity)));
}

/**
 * Canonical sort: by `start`, then `pitch`. Returns a new array (pure).
 * Mirrors the bridge's canonical ordering so round-trips are stable.
 */
export function sortNotes(notes: readonly GenNote[]): GenNote[] {
  return [...notes].sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}
