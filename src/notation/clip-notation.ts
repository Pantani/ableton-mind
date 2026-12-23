/**
 * Compact clip notation — a token-efficient text DSL for MIDI notes.
 *
 * It is an alternative to verbose JSON note arrays, round-trippable with
 * `parseNotation` / `renderNotation`.
 *
 * GRAMMAR
 * -------
 * A clip is a list of NOTE events separated by `;` or newlines. Blank events
 * are ignored; `//` starts a line/segment comment.
 *
 *   event    := POSITION PITCH [DURATION] [VELOCITY] [FLAG]
 *               (tokens are space-separated; after POSITION and PITCH the
 *                remaining tokens may appear in any order)
 *
 *   POSITION := bar and beat, 1-based, as `bar|beat` or `bar.beat`.
 *               The beat may be fractional (`1|2.5`). With beatsPerBar = 4
 *               (default): `1|1` → 0 beats, `1|3` → 2 beats, `2|1` → 4 beats.
 *
 *   PITCH    := a note name + octave (`C3`, `F#4`, `Eb2`; C3 = MIDI 60),
 *               or a raw MIDI number 0..127.
 *
 *   DURATION := a note value as a fraction of a whole note — `1/4` (a quarter
 *               = 1 beat in 4/4), `1/8`, `3/8` (dotted quarter), `1/1` (whole
 *               = 4 beats); or explicit beats with a `b` prefix (`b1.5`); or a
 *               bare decimal in beats (`1.5`). Default: a quarter note.
 *
 *   VELOCITY := `v` + 0..127, e.g. `v100`. Default 100.
 *
 *   FLAG     := `x` marks the note muted.
 *
 * EXAMPLE
 *   1|1 C3 1/4 v100; 1|3 E3; 2|1 G3 1/2 x
 *
 * Canonical render form: `bar|beat PITCH <fraction|b-beats> v<vel>[ x]`.
 */

import { formatPitch, midiFromName } from "../generators/theory.js";
import { type GenNote, clampPitch, clampVelocity, sortNotes } from "../generators/types.js";

export interface NotationOptions {
  /** Beats per bar for POSITION math. Default 4. */
  beatsPerBar?: number;
  /** Beats in a whole note for DURATION fractions. Default 4 (i.e. 4/4). */
  beatsPerWholeNote?: number;
  /** Velocity assigned when an event omits one. Default 100. */
  defaultVelocity?: number;
  /** Duration (beats) assigned when an event omits one. Default = a quarter note. */
  defaultDurationBeats?: number;
}

interface ResolvedOptions {
  beatsPerBar: number;
  beatsPerWholeNote: number;
  defaultVelocity: number;
  defaultDurationBeats: number;
}

function resolve(opts: NotationOptions): ResolvedOptions {
  const beatsPerWholeNote = opts.beatsPerWholeNote ?? 4;
  return {
    beatsPerBar: opts.beatsPerBar ?? 4,
    beatsPerWholeNote,
    defaultVelocity: opts.defaultVelocity ?? 100,
    defaultDurationBeats: opts.defaultDurationBeats ?? beatsPerWholeNote / 4,
  };
}

/**
 * Formats a finite number as a plain decimal the parser accepts, round-tripping
 * exactly. Uses the shortest representation (`Number.prototype.toString`), which
 * preserves full precision (so `1/3` → `0.3333333333333333`, not a truncated
 * `0.333333`). Exponential forms — which `toString` emits for very small (e.g.
 * `1e-21`) or very large (e.g. `1e+21`) magnitudes — are expanded to a plain
 * decimal, so the renderer NEVER emits a form the parser rejects. Because the
 * full digits are always preserved, a non-zero value is never collapsed to `0`
 * (which the parser rejects as a non-positive duration).
 */
function fmt(n: number): string {
  const s = String(n);
  if (!/[eE]/.test(s)) return s;
  return expandExponential(s);
}

/**
 * Expands a JS exponential string (e.g. "1e-21", "-1.5e+30") to a plain decimal
 * string carrying the same digits, so `Number.parseFloat` recovers the exact
 * value. Trailing fractional zeros are trimmed.
 */
function expandExponential(s: string): string {
  const m = /^(-?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/.exec(s);
  if (!m) return s;
  const sign = m[1] ?? "";
  const intDigits = m[2] ?? "0";
  const fracDigits = m[3] ?? "";
  const exp = Number.parseInt(m[4] ?? "0", 10);
  const digits = intDigits + fracDigits;
  // Position of the decimal point, counted from the left of `digits`.
  const point = intDigits.length + exp;
  let body: string;
  if (point <= 0) {
    body = `0.${"0".repeat(-point)}${digits}`;
  } else if (point >= digits.length) {
    body = digits + "0".repeat(point - digits.length);
  } else {
    body = `${digits.slice(0, point)}.${digits.slice(point)}`;
  }
  if (body.includes(".")) body = body.replace(/0+$/, "").replace(/\.$/, "");
  return `${sign}${body}`;
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

// ---------- parse ------------------------------------------------------------

function splitFirst(tok: string, sep: string): [string, string] {
  const idx = tok.indexOf(sep);
  return [tok.slice(0, idx), tok.slice(idx + 1)];
}

function parsePosition(tok: string, beatsPerBar: number): number {
  let barStr: string;
  let beatStr: string;
  if (tok.includes("|")) [barStr, beatStr] = splitFirst(tok, "|");
  else if (tok.includes(".")) [barStr, beatStr] = splitFirst(tok, ".");
  else throw new Error(`invalid position (expected bar|beat): ${tok}`);
  const bar = Number.parseInt(barStr, 10);
  const beat = Number.parseFloat(beatStr);
  if (!Number.isFinite(bar) || bar < 1) throw new Error(`invalid bar in position: ${tok}`);
  if (!Number.isFinite(beat) || beat < 1) throw new Error(`invalid beat in position: ${tok}`);
  // Split the 1-based beat into its integer and fractional parts so the `-1`
  // applies only to the (exact) integer. Recombining `intBeat + frac` into one
  // float and subtracting 1 injects round-off — e.g. a rendered
  // "1.3333333333333333" would parse back to 0.33333333333333326 instead of 1/3.
  const dot = beatStr.indexOf(".");
  const intBeat = Number.parseInt(dot === -1 ? beatStr : beatStr.slice(0, dot) || "0", 10);
  const frac = dot === -1 ? 0 : Number.parseFloat(`0.${beatStr.slice(dot + 1)}`);
  return (bar - 1) * beatsPerBar + (intBeat - 1) + frac;
}

function parsePitchToken(tok: string): number {
  if (/^\d+$/.test(tok)) return clampPitch(Number.parseInt(tok, 10));
  const m = /^([A-Ga-g][#sb]*)(-?\d+)$/.exec(tok);
  if (!m) throw new Error(`invalid pitch: ${tok}`);
  return clampPitch(midiFromName(m[1] ?? "C", Number.parseInt(m[2] ?? "0", 10)));
}

function parseDurationToken(tok: string, beatsPerWholeNote: number): number | null {
  const frac = /^(\d+)\/(\d+)$/.exec(tok);
  if (frac) {
    const num = Number.parseInt(frac[1] ?? "0", 10);
    const den = Number.parseInt(frac[2] ?? "1", 10);
    if (den === 0) throw new Error(`invalid duration (zero denominator): ${tok}`);
    return (num / den) * beatsPerWholeNote;
  }
  if (/^b-?\d*\.?\d+$/.test(tok)) return Number.parseFloat(tok.slice(1));
  if (/^\d*\.?\d+$/.test(tok)) return Number.parseFloat(tok);
  return null;
}

/** Parses compact notation text into canonical, sorted notes. */
export function parseNotation(text: string, opts: NotationOptions = {}): GenNote[] {
  const o = resolve(opts);
  const events = text
    .replace(/\/\/[^\n;]*/g, "")
    .split(/[;\n]+/)
    .map((e) => e.trim())
    .filter((e) => e.length > 0);

  const notes: GenNote[] = [];
  for (const event of events) {
    const tokens = event.split(/\s+/).filter((t) => t.length > 0);
    if (tokens.length < 2) throw new Error(`event needs a position and a pitch: "${event}"`);
    const start = parsePosition(tokens[0] ?? "", o.beatsPerBar);
    const pitch = parsePitchToken(tokens[1] ?? "");

    let duration: number | null = null;
    let velocity: number | null = null;
    let mute = false;

    for (const tok of tokens.slice(2)) {
      if (/^[vV]\d+$/.test(tok)) {
        velocity = clampVelocity(Number.parseInt(tok.slice(1), 10));
        continue;
      }
      if (tok === "x" || tok === "X") {
        mute = true;
        continue;
      }
      const dur = parseDurationToken(tok, o.beatsPerWholeNote);
      if (dur !== null) {
        if (dur <= 0) throw new Error(`duration must be > 0: "${event}"`);
        duration = dur;
        continue;
      }
      throw new Error(`unrecognized token "${tok}" in event "${event}"`);
    }

    const note: GenNote = {
      pitch,
      start,
      duration: duration ?? o.defaultDurationBeats,
      velocity: velocity ?? o.defaultVelocity,
    };
    if (mute) note.mute = true;
    notes.push(note);
  }

  return sortNotes(notes);
}

// ---------- render -----------------------------------------------------------

/** Epsilon bounding the invalid negative float residue from the bar subtraction. */
const BEAT_EPSILON = 1e-9;

/**
 * Clamps ONLY the invalid residue of the bar subtraction
 * `start - (bar-1)*beatsPerBar` to 0. With a fractional `beatsPerBar` that
 * subtraction can leave a tiny NEGATIVE residue (e.g. `-2.22e-16` for start=1.7,
 * beatsPerBar=0.1), which would otherwise floor to `-1` and render an invalid
 * `bar|0.999…` position (beat < 1) the parser rejects. Only a near-zero negative
 * residue is corrected.
 *
 * A genuine NON-NEGATIVE fractional offset is left exactly as-is — including one
 * a hair below an integer such as `3.9999999999` — so the start round-trips
 * precisely instead of being snapped up to the next beat (which would shift the
 * timing). Normalizing those would trade a real timing bug for a cosmetic one.
 */
function normalizeBeatOffset(offset: number): number {
  if (offset < 0 && offset > -BEAT_EPSILON) return 0;
  // Collapse a possible -0 to 0 so it never renders oddly.
  return offset === 0 ? 0 : offset;
}

function renderPosition(start: number, beatsPerBar: number): string {
  const bar = Math.floor(start / beatsPerBar) + 1;
  // 0-based beats within the bar; clear only the invalid negative residue BEFORE
  // splitting into integer beat + fraction, so a value a hair below 0 does not
  // produce beat 0 or an invalid rendered position. Valid fractional offsets are
  // preserved exactly (see normalizeBeatOffset).
  const offset = normalizeBeatOffset(start - (bar - 1) * beatsPerBar);
  const intOffset = Math.floor(offset);
  const frac = offset - intOffset;
  const intBeat = intOffset + 1; // 1-based integer beat
  // Emit the integer beat and the fractional remainder separately so parsing
  // can apply the 1-based `-1` to the integer alone (see parsePosition). Adding
  // 1 to a fractional offset here and subtracting it back there would drift.
  if (frac === 0) return `${bar}|${intBeat}`;
  // For 0 < frac < 1, fmt(frac) is "0.xxx"; keep the ".xxx" tail after the beat.
  return `${bar}|${intBeat}${fmt(frac).slice(1)}`;
}

function renderDuration(duration: number, beatsPerWholeNote: number): string {
  const value = duration / beatsPerWholeNote; // fraction of a whole note
  for (const den of [1, 2, 4, 8, 16, 32, 64]) {
    const numRaw = value * den;
    const num = Math.round(numRaw);
    if (num >= 1 && Math.abs(numRaw - num) < 1e-9) {
      const g = gcd(num, den);
      const n = num / g;
      const d = den / g;
      // Only emit the fraction when it parses back to EXACTLY this duration
      // (mirroring parseDurationToken: `(n/d) * beatsPerWholeNote`). The `1e-9`
      // rounding above accepts near-fractions like 1.0000000001 → 1/4, which
      // would parse back to 1 — a lossy round-trip. Fall through to the
      // plain-decimal `b<beats>` form, which round-trips exactly.
      if ((n / d) * beatsPerWholeNote === duration) return `${n}/${d}`;
    }
  }
  return `b${fmt(duration)}`;
}

/** Renders notes into canonical compact notation text. */
export function renderNotation(notes: readonly GenNote[], opts: NotationOptions = {}): string {
  const o = resolve(opts);
  return sortNotes(notes)
    .map((n) => {
      const parts = [
        renderPosition(n.start, o.beatsPerBar),
        formatPitch(n.pitch),
        renderDuration(n.duration, o.beatsPerWholeNote),
        `v${n.velocity ?? o.defaultVelocity}`,
      ];
      if (n.mute) parts.push("x");
      return parts.join(" ");
    })
    .join("; ");
}
