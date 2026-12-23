/**
 * Voice-led melody generator.
 *
 * Given a chord progression, picks melody notes from each chord's tones using
 * nearest-tone voice leading (minimal movement from the previous note) so the
 * line stays smooth. Deterministic: any choice among equidistant tones is
 * resolved by a seeded RNG.
 */

import { createRng } from "./prng.js";
import type { Chord } from "./theory.js";
import { type GenNote, clampPitch, clampVelocity, sortNotes } from "./types.js";

export interface VoiceLedMelodyOptions {
  /** Beats each chord occupies. Default 4. */
  beatsPerChord?: number;
  /** Melody notes per chord. Default 2. */
  notesPerChord?: number;
  /** Semitone offset applied to chord tones for the melody register. Default +12. */
  register?: number;
  /** Seed for deterministic tie-breaking. Default 1. */
  seed?: number;
}

export function voiceLedMelody(
  progression: readonly Chord[],
  opts: VoiceLedMelodyOptions = {},
): GenNote[] {
  const beatsPerChord = opts.beatsPerChord ?? 4;
  const notesPerChord = Math.max(1, Math.floor(opts.notesPerChord ?? 2));
  const register = opts.register ?? 12;
  const rng = createRng(opts.seed ?? 1);
  const step = beatsPerChord / notesPerChord;

  const notes: GenNote[] = [];
  let prev: number | null = null;

  progression.forEach((chord, c) => {
    const candidates = chord.pitches.map((p) => clampPitch(p + register));
    if (candidates.length === 0) return;
    for (let j = 0; j < notesPerChord; j++) {
      const start = c * beatsPerChord + j * step;
      let pitch: number;
      if (prev === null) {
        // Start on a chord tone near the middle of the voicing (the third).
        pitch = candidates[Math.min(1, candidates.length - 1)] ?? candidates[0] ?? 60;
      } else {
        const reference = prev;
        const sorted = [...candidates].sort(
          (a, b) => Math.abs(a - reference) - Math.abs(b - reference) || a - b,
        );
        const nearest = sorted[0] ?? reference;
        const moving = sorted.find((p) => p !== reference) ?? nearest;
        // Mostly keep the line moving; occasionally let it rest on the nearest tone.
        pitch = rng.next() < 0.25 ? nearest : moving;
      }
      const velocity = clampVelocity(88 + rng.range(-6, 12));
      notes.push({ pitch, start, duration: step, velocity });
      prev = pitch;
    }
  });

  return sortNotes(notes);
}
