/**
 * Walking bass generator.
 *
 * Produces one bass note per beat for each chord: the root on the downbeat,
 * chord tones through the middle, and a half-step approach into the next
 * chord's root on the last beat (a classic walking/turnaround figure).
 * Deterministic; the seed only varies velocity humanization slightly.
 */

import { createRng } from "./prng.js";
import { type Chord, octaveBaseMidi } from "./theory.js";
import { type GenNote, clampPitch, clampVelocity, sortNotes } from "./types.js";

export interface WalkingBassOptions {
  /** Beats each chord occupies (also the number of bass notes). Default 4. */
  beatsPerChord?: number;
  /** Bass register octave (C3 = 60 convention). Default 1. */
  octave?: number;
  /** Seed for deterministic velocity shaping. Default 2. */
  seed?: number;
}

export function walkingBass(
  progression: readonly Chord[],
  opts: WalkingBassOptions = {},
): GenNote[] {
  const beatsPerChord = opts.beatsPerChord ?? 4;
  const octave = opts.octave ?? 1;
  const rng = createRng(opts.seed ?? 2);
  const notesPerChord = Math.max(1, Math.round(beatsPerChord));
  const octBase = octaveBaseMidi(octave);
  const pcOf = (pitch: number): number => ((pitch % 12) + 12) % 12;
  const bassOf = (pitch: number): number => octBase + pcOf(pitch);

  const notes: GenNote[] = [];

  progression.forEach((chord, c) => {
    if (chord.pitches.length === 0) return;
    const next = progression[(c + 1) % progression.length];
    const root = bassOf(chord.root);
    const toneClasses = chord.pitches.map(pcOf);

    for (let b = 0; b < notesPerChord; b++) {
      const start = c * beatsPerChord + b;
      let pitch: number;
      if (b === 0) {
        pitch = root;
      } else if (b === notesPerChord - 1 && next) {
        // Chromatic approach into the next chord's root from below.
        const nextRoot = bassOf(next.root);
        pitch = nextRoot >= 1 ? nextRoot - 1 : nextRoot + 1;
      } else {
        const tc = toneClasses[b % toneClasses.length] ?? toneClasses[0] ?? pcOf(root);
        pitch = octBase + tc;
        if (pitch < root) pitch += 12;
      }
      const velocity = clampVelocity(92 + rng.range(-4, 8));
      notes.push({ pitch: clampPitch(pitch), start, duration: 1, velocity });
    }
  });

  return sortNotes(notes);
}
