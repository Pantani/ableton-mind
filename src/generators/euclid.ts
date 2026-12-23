/**
 * Euclidean rhythm generator (Bjorklund's algorithm).
 *
 * `euclid(steps, pulses, rotation)` distributes `pulses` onsets as evenly as
 * possible across `steps` slots, then rotates the result. Returns the **onset
 * step indices** (0-based, ascending) — "beat positions" in step units. A tool
 * maps those to clip beats by multiplying by a step length.
 *
 * Examples (canonical patterns):
 *   euclid(8, 3) -> [0, 3, 6]      (x . . x . . x .)
 *   euclid(8, 5) -> [0, 2, 4, 6, 7]
 *   euclid(16, 4) -> [0, 4, 8, 12]
 */

/** Builds the even on/off pattern via Bjorklund's algorithm. */
function bjorklund(steps: number, pulses: number): boolean[] {
  if (pulses <= 0) return new Array<boolean>(steps).fill(false);
  if (pulses >= steps) return new Array<boolean>(steps).fill(true);

  let groups: boolean[][] = Array.from({ length: pulses }, () => [true]);
  let remainders: boolean[][] = Array.from({ length: steps - pulses }, () => [false]);

  while (remainders.length > 1) {
    const count = Math.min(groups.length, remainders.length);
    const merged: boolean[][] = [];
    for (let i = 0; i < count; i++) {
      merged.push([...(groups[i] ?? []), ...(remainders[i] ?? [])]);
    }
    const leftover =
      groups.length > remainders.length ? groups.slice(count) : remainders.slice(count);
    groups = merged;
    remainders = leftover;
  }

  return [...groups, ...remainders].flat();
}

/** Rotates an array left by `n` steps (cyclic, handles negatives). */
function rotateLeft<T>(arr: readonly T[], n: number): T[] {
  const len = arr.length;
  if (len === 0) return [];
  const r = ((n % len) + len) % len;
  return [...arr.slice(r), ...arr.slice(0, r)];
}

/**
 * Returns onset step indices for the Euclidean rhythm E(steps, pulses),
 * rotated left by `rotation` steps.
 */
export function euclid(steps: number, pulses: number, rotation = 0): number[] {
  if (!Number.isInteger(steps) || steps <= 0) {
    throw new Error(`euclid: steps must be a positive integer (got ${steps})`);
  }
  if (!Number.isInteger(pulses) || pulses < 0) {
    throw new Error(`euclid: pulses must be a non-negative integer (got ${pulses})`);
  }
  if (pulses > steps) {
    throw new Error(`euclid: pulses (${pulses}) cannot exceed steps (${steps})`);
  }
  if (!Number.isInteger(rotation)) {
    throw new Error(`euclid: rotation must be an integer (got ${rotation})`);
  }

  const pattern = rotateLeft(bjorklund(steps, pulses), rotation);
  const onsets: number[] = [];
  for (let i = 0; i < pattern.length; i++) {
    if (pattern[i]) onsets.push(i);
  }
  return onsets;
}
