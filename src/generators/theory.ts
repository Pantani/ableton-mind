/**
 * Music-theory helpers for the generators.
 *
 * Scale intervals and root-note names are read from the embedded knowledge
 * base (`src/knowledge/scales.json`) — we do NOT keep a parallel scale table.
 * Only the chord-quality logic and the starter *progression* table (which the
 * knowledge base does not provide) live here, as the contract allows.
 *
 * Pitch convention: C3 = MIDI 60 (Ableton Live default), so
 *   midi = (octave + 2) * 12 + pitchClass.
 */

import scalesData from "../knowledge/scales.json" with { type: "json" };

export const NOTE_NAMES_SHARP = [
  "C",
  "C#",
  "D",
  "D#",
  "E",
  "F",
  "F#",
  "G",
  "G#",
  "A",
  "A#",
  "B",
] as const;

const LETTER_PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** MIDI number of the note C in a given octave (C3 = 60). */
export function octaveBaseMidi(octave: number): number {
  return (octave + 2) * 12;
}

/** Parses a pitch-class name like `C`, `C#`, `Db`, `Fs` into 0..11. */
export function pitchClassFromName(name: string): number {
  const m = /^([A-Ga-g])([#sb]*)$/.exec(name.trim());
  if (!m) throw new Error(`invalid note name: ${name}`);
  const letter = (m[1] ?? "").toUpperCase();
  const accidentals = m[2] ?? "";
  let pc = LETTER_PC[letter];
  if (pc === undefined) throw new Error(`invalid note letter: ${name}`);
  for (const ch of accidentals) {
    if (ch === "#" || ch === "s") pc += 1;
    else if (ch === "b") pc -= 1;
  }
  return ((pc % 12) + 12) % 12;
}

/** Converts a pitch name + octave (e.g. `C`, 3) to a MIDI pitch. */
export function midiFromName(name: string, octave: number): number {
  return octaveBaseMidi(octave) + pitchClassFromName(name);
}

/** Formats a MIDI pitch as `{name, octave}` using sharps (C3 = 60). */
export function pitchToNameOctave(pitch: number): { name: string; octave: number } {
  const pc = ((pitch % 12) + 12) % 12;
  const octave = Math.floor(pitch / 12) - 2;
  return { name: NOTE_NAMES_SHARP[pc] ?? "C", octave };
}

/** Formats a MIDI pitch as a compact string like `C3` / `F#4`. */
export function formatPitch(pitch: number): string {
  const { name, octave } = pitchToNameOctave(pitch);
  return `${name}${octave}`;
}

interface ScaleEntry {
  name: string;
  intervals: number[];
}

const SCALES: ScaleEntry[] = scalesData.scales;

const SCALE_ALIASES: Record<string, string> = {
  major: "Major",
  maj: "Major",
  ionian: "Major",
  minor: "Minor",
  min: "Minor",
  m: "Minor",
  "natural minor": "Minor",
  aeolian: "Aeolian",
  dorian: "Dorian",
  phrygian: "Phrygian",
  lydian: "Lydian",
  mixolydian: "Mixolydian",
  locrian: "Locrian",
  "harmonic minor": "Harmonic Minor",
  "melodic minor": "Melodic Minor",
  "pentatonic major": "Pentatonic Major",
  "pentatonic minor": "Pentatonic Minor",
  blues: "Blues",
};

/** Looks up scale intervals by name (case-insensitive, with common aliases). */
export function getScaleIntervals(name: string): number[] {
  const key = name.trim().toLowerCase();
  const canonical = SCALE_ALIASES[key];
  const target = (canonical ?? name).toLowerCase();
  const entry = SCALES.find((s) => s.name.toLowerCase() === target);
  if (!entry) throw new Error(`unknown scale: ${name}`);
  return entry.intervals;
}

export interface ParsedKey {
  rootPc: number;
  scaleName: string;
  intervals: number[];
}

/**
 * Parses a key such as `C major`, `A minor`, `C`, `Am`, `F# dorian`.
 * Defaults to the major scale when no quality/scale is given.
 */
export function parseKey(key: string): ParsedKey {
  const trimmed = key.trim();
  const m = /^([A-Ga-g][#sb]*)\s*(.*)$/.exec(trimmed);
  if (!m) throw new Error(`invalid key: ${key}`);
  const rootPc = pitchClassFromName(m[1] ?? "C");
  let rest = (m[2] ?? "").trim();
  if (rest === "") rest = "major";
  // Allow the shorthand "Am" (root immediately followed by `m`).
  const scaleName = rest.toLowerCase() === "m" ? "minor" : rest;
  const intervals = getScaleIntervals(scaleName);
  return { rootPc, scaleName, intervals };
}

export interface Chord {
  /** The roman-numeral token as resolved (e.g. `I`, `vi`, `V7`). */
  roman: string;
  /** Scale degree 1..7. */
  degree: number;
  /** Whether a diatonic seventh was stacked. */
  seventh: boolean;
  /** MIDI pitch of the chord root. */
  root: number;
  /** MIDI pitches, ascending. */
  pitches: number[];
}

const ROMAN_DEGREES: Array<[string, number]> = [
  ["vii", 7],
  ["iii", 3],
  ["vi", 6],
  ["iv", 4],
  ["ii", 2],
  ["v", 5],
  ["i", 1],
];

/** Parses one roman-numeral token (case-insensitive) into a degree + 7th flag. */
export function parseRoman(token: string): { degree: number; seventh: boolean; label: string } {
  const raw = token.trim();
  const seventh = /7/.test(raw);
  const lower = raw.toLowerCase().replace(/[^iv1-7]/g, "");
  // Numeric degree shorthand (1..7).
  const numeric = /^[1-7]$/.exec(lower);
  if (numeric) {
    const degree = Number(lower);
    return { degree, seventh, label: raw };
  }
  for (const [roman, degree] of ROMAN_DEGREES) {
    if (lower.startsWith(roman)) return { degree, seventh, label: raw };
  }
  throw new Error(`invalid roman numeral: ${token}`);
}

/** Starter progression table — real, widely-used chord loops, by genre/name. */
export const PROGRESSIONS: Record<string, string[]> = {
  pop: ["I", "V", "vi", "IV"],
  "pop-punk": ["I", "V", "vi", "IV"],
  axis: ["I", "V", "vi", "IV"],
  fifties: ["I", "vi", "IV", "V"],
  doowop: ["I", "vi", "IV", "V"],
  ballad: ["I", "V", "vi", "iii", "IV", "I", "IV", "V"],
  canon: ["I", "V", "vi", "iii", "IV", "I", "IV", "V"],
  folk: ["I", "IV", "V"],
  rock: ["I", "IV", "V", "IV"],
  edm: ["vi", "IV", "I", "V"],
  dance: ["vi", "IV", "I", "V"],
  epic: ["vi", "IV", "I", "V"],
  jazz: ["ii", "V", "I"],
  "ii-v-i": ["ii", "V", "I"],
  turnaround: ["I", "vi", "ii", "V"],
  lofi: ["ii", "V", "I", "vi"],
  rnb: ["I", "iii", "vi", "ii"],
  house: ["i", "VI", "III", "VII"],
  "deep-house": ["i", "VI", "III", "VII"],
  blues: ["I", "I", "I", "I", "IV", "IV", "I", "I", "V", "IV", "I", "V"],
};

/** Splits a progression pattern string like `I-V-vi-IV` or `I V vi IV`. */
function splitPattern(pattern: string): string[] {
  return pattern
    .split(/[\s,|\-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
}

/**
 * Resolves `genreOrPattern` to roman-numeral tokens: a named genre from the
 * starter table, otherwise a free pattern string.
 */
export function resolveProgressionTokens(genreOrPattern: string): string[] {
  const key = genreOrPattern.trim().toLowerCase();
  const named = PROGRESSIONS[key];
  if (named) return named;
  const tokens = splitPattern(genreOrPattern);
  if (tokens.length === 0) throw new Error(`empty progression: ${genreOrPattern}`);
  return tokens;
}

/** Absolute semitone of the nth scale degree (0-based), wrapping octaves. */
function scaleDegreeSemitone(intervals: number[], degreeIndex: number): number {
  const len = intervals.length;
  const octave = Math.floor(degreeIndex / len);
  const within = ((degreeIndex % len) + len) % len;
  return (intervals[within] ?? 0) + 12 * octave;
}

export interface ChordProgressionOptions {
  /** Octave for chord roots (C3 = 60 convention). Default 3. */
  octave?: number;
}

/**
 * Builds diatonic chords for `key` following `genreOrPattern`.
 *
 * Each roman numeral becomes a triad (or seventh) stacked in thirds within the
 * key's scale, so the chord quality follows the scale automatically.
 */
export function chordProgression(
  key: string,
  genreOrPattern: string,
  opts: ChordProgressionOptions = {},
): Chord[] {
  const { rootPc, intervals } = parseKey(key);
  const base = octaveBaseMidi(opts.octave ?? 3) + rootPc;
  const tokens = resolveProgressionTokens(genreOrPattern);

  return tokens.map((token) => {
    const { degree, seventh, label } = parseRoman(token);
    const di = degree - 1;
    const offsets = seventh ? [di, di + 2, di + 4, di + 6] : [di, di + 2, di + 4];
    const pitches = offsets.map((o) => base + scaleDegreeSemitone(intervals, o));
    return {
      roman: label,
      degree,
      seventh,
      root: pitches[0] ?? base,
      pitches,
    };
  });
}

/** Snaps a MIDI pitch to the nearest tone of the given scale (root + intervals). */
export function snapToScale(pitch: number, rootPc: number, intervals: number[]): number {
  const scalePcs = intervals.map((i) => (((rootPc + i) % 12) + 12) % 12);
  let best = pitch;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const pc of scalePcs) {
    // Closest placement of this pitch-class to `pitch`.
    const candidate = pc + 12 * Math.round((pitch - pc) / 12);
    const dist = Math.abs(candidate - pitch);
    if (dist < bestDist || (dist === bestDist && candidate < best)) {
      best = candidate;
      bestDist = dist;
    }
  }
  return best;
}
