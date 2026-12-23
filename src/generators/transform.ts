/**
 * Pure note transforms.
 *
 * `transformNotes(notes, op, opts)` returns a NEW note array; it never mutates
 * the input. Every op is deterministic — `humanize` draws its jitter from a
 * seeded RNG so the same seed always yields the same result.
 */

import { createRng } from "./prng.js";
import { getScaleIntervals, pitchClassFromName, snapToScale } from "./theory.js";
import { type GenNote, clampPitch, clampVelocity, sortNotes } from "./types.js";

export type TransformOp =
  | "transpose"
  | "invert"
  | "retrograde"
  | "augment"
  | "diminish"
  | "to_scale"
  | "humanize";

export interface TransformOptions {
  /** transpose: signed semitones. Default 0. */
  semitones?: number;
  /** invert: axis pitch. Default = first note's pitch. */
  pivot?: number;
  /** augment/diminish: time scaling factor. Defaults 2 (augment) / 0.5 (diminish). */
  factor?: number;
  /** to_scale: root as a pitch name (`C`, `F#`) or pitch class 0..11. Default 0 (C). */
  root?: string | number;
  /** to_scale: scale name. Default `major`. */
  scale?: string;
  /** humanize: RNG seed. Default 7. */
  seed?: number;
  /** humanize: max absolute start jitter in beats. Default 0.02. */
  timing?: number;
  /** humanize: max absolute velocity jitter. Default 8. */
  velocity?: number;
}

function rootToPc(root: string | number | undefined): number {
  if (root === undefined) return 0;
  if (typeof root === "number") return ((Math.round(root) % 12) + 12) % 12;
  return pitchClassFromName(root);
}

/**
 * Applies `op` to `notes` and returns the transformed, canonically-sorted
 * result. The input array and its note objects are left untouched.
 */
export function transformNotes(
  notes: readonly GenNote[],
  op: TransformOp,
  opts: TransformOptions = {},
): GenNote[] {
  const clone = (n: GenNote): GenNote => ({ ...n });

  switch (op) {
    case "transpose": {
      const semis = opts.semitones ?? 0;
      return sortNotes(notes.map((n) => ({ ...clone(n), pitch: clampPitch(n.pitch + semis) })));
    }
    case "invert": {
      const pivot = opts.pivot ?? notes[0]?.pitch ?? 60;
      return sortNotes(notes.map((n) => ({ ...clone(n), pitch: clampPitch(2 * pivot - n.pitch) })));
    }
    case "retrograde": {
      if (notes.length === 0) return [];
      const span = notes.reduce((max, n) => Math.max(max, n.start + n.duration), 0);
      return sortNotes(notes.map((n) => ({ ...clone(n), start: span - (n.start + n.duration) })));
    }
    case "augment":
    case "diminish": {
      const factor = opts.factor ?? (op === "augment" ? 2 : 0.5);
      return sortNotes(
        notes.map((n) => ({
          ...clone(n),
          start: n.start * factor,
          duration: n.duration * factor,
        })),
      );
    }
    case "to_scale": {
      const rootPc = rootToPc(opts.root);
      const intervals = getScaleIntervals(opts.scale ?? "major");
      return sortNotes(
        notes.map((n) => ({
          ...clone(n),
          pitch: clampPitch(snapToScale(n.pitch, rootPc, intervals)),
        })),
      );
    }
    case "humanize": {
      const rng = createRng(opts.seed ?? 7);
      const timing = opts.timing ?? 0.02;
      const velJitter = opts.velocity ?? 8;
      return sortNotes(
        notes.map((n) => {
          const start = Math.max(0, n.start + rng.range(-timing, timing));
          const baseVel = n.velocity ?? 100;
          const velocity = clampVelocity(baseVel + rng.range(-velJitter, velJitter));
          return { ...clone(n), start, velocity };
        }),
      );
    }
    default: {
      const exhaustive: never = op;
      throw new Error(`unknown transform op: ${String(exhaustive)}`);
    }
  }
}
