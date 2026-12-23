/**
 * Deterministic PRNG for seeded generation (e.g. `humanize`).
 *
 * `mulberry32` — tiny, fast, well-distributed 32-bit generator. Given the same
 * seed it always produces the same sequence, which is what keeps every
 * generator and transform fully reproducible for tests and for the verify loop.
 */

export interface Rng {
  /** Next float in [0, 1). */
  next(): number;
  /** Next float in [min, max). */
  range(min: number, max: number): number;
}

/** Creates a deterministic RNG seeded by `seed` (defaults to a fixed seed). */
export function createRng(seed = 0x9e3779b9): Rng {
  let a = seed >>> 0;
  const next = (): number => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (min, max) => min + next() * (max - min),
  };
}
