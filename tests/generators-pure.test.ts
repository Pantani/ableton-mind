/**
 * Cycle C — pure generator functions (deterministic, no I/O).
 */

import { describe, expect, it } from "vitest";

import {
  type GenNote,
  chordProgression,
  euclid,
  midiFromName,
  parseKey,
  parseRoman,
  pitchClassFromName,
  resolveProgressionTokens,
  transformNotes,
  voiceLedMelody,
  walkingBass,
} from "../src/generators/index.js";

describe("euclid", () => {
  it("produces canonical Bjorklund patterns", () => {
    expect(euclid(8, 3)).toEqual([0, 3, 6]);
    expect(euclid(8, 5)).toEqual([0, 2, 3, 5, 6]);
    expect(euclid(16, 4)).toEqual([0, 4, 8, 12]);
  });

  it("handles the degenerate edges", () => {
    expect(euclid(4, 0)).toEqual([]);
    expect(euclid(4, 4)).toEqual([0, 1, 2, 3]);
  });

  it("rotates the pattern left", () => {
    expect(euclid(8, 3, 1)).toEqual([2, 5, 7]);
    // A full rotation is identity.
    expect(euclid(8, 3, 8)).toEqual(euclid(8, 3, 0));
  });

  it("validates arguments", () => {
    expect(() => euclid(0, 1)).toThrow();
    expect(() => euclid(4, 5)).toThrow();
    expect(() => euclid(4.5, 1)).toThrow();
  });
});

describe("chordProgression", () => {
  it("builds diatonic triads for a major key", () => {
    const chords = chordProgression("C major", "I-V-vi-IV");
    expect(chords.map((c) => c.pitches)).toEqual([
      [60, 64, 67], // C major
      [67, 71, 74], // G major
      [69, 72, 76], // A minor
      [65, 69, 72], // F major
    ]);
  });

  it("resolves genre names from the starter table", () => {
    const fromGenre = chordProgression("C major", "pop");
    const fromPattern = chordProgression("C major", "I-V-vi-IV");
    expect(fromGenre.map((c) => c.pitches)).toEqual(fromPattern.map((c) => c.pitches));
  });

  it("respects minor keys", () => {
    const chords = chordProgression("A minor", "i");
    expect(chords[0]?.pitches).toEqual([69, 72, 76]); // A C E
  });

  it("stacks sevenths on an explicit seventh suffix (I7/V7)", () => {
    const [chord] = chordProgression("C major", "I7");
    expect(chord?.seventh).toBe(true);
    expect(chord?.pitches).toHaveLength(4);
  });

  it("treats a bare numeric degree ('7' == vii) as a triad, not a seventh", () => {
    expect(parseRoman("7")).toEqual({ degree: 7, seventh: false, label: "7" });
    const [chord] = chordProgression("C major", "7");
    expect(chord?.seventh).toBe(false);
    expect(chord?.pitches).toHaveLength(3); // B D F triad
  });

  it("parses keys and roman numerals", () => {
    expect(parseKey("C").scaleName.toLowerCase()).toContain("major");
    expect(parseKey("Am").rootPc).toBe(9);
    expect(parseRoman("vi7")).toEqual({ degree: 6, seventh: true, label: "vi7" });
    expect(resolveProgressionTokens("I V vi IV")).toEqual(["I", "V", "vi", "IV"]);
  });
});

describe("note-name → pitch (accidental octave carry)", () => {
  it("carries an accidental across the octave boundary in absolute MIDI pitch", () => {
    expect(midiFromName("C", 3)).toBe(60);
    expect(midiFromName("B#", 3)).toBe(72); // B3=71, sharp carries up an octave
    expect(midiFromName("Cb", 3)).toBe(59); // C3=60, flat carries down an octave
    expect(midiFromName("F#", 4)).toBe(78);
  });

  it("still wraps to a pitch class for pitch-class-only callers", () => {
    expect(pitchClassFromName("B#")).toBe(0);
    expect(pitchClassFromName("Cb")).toBe(11);
  });
});

describe("voiceLedMelody", () => {
  const chords = chordProgression("C major", "I-V-vi-IV");

  it("is deterministic for a fixed seed", () => {
    const a = voiceLedMelody(chords, { seed: 42, notesPerChord: 2 });
    const b = voiceLedMelody(chords, { seed: 42, notesPerChord: 2 });
    expect(a).toEqual(b);
  });

  it("emits notesPerChord notes per chord in range", () => {
    const notes = voiceLedMelody(chords, { seed: 1, notesPerChord: 2, beatsPerChord: 4 });
    expect(notes).toHaveLength(chords.length * 2);
    for (const n of notes) {
      expect(n.pitch).toBeGreaterThanOrEqual(0);
      expect(n.pitch).toBeLessThanOrEqual(127);
      expect(n.duration).toBeGreaterThan(0);
    }
  });
});

describe("walkingBass", () => {
  const chords = chordProgression("C major", "I-V-vi-IV");

  it("is deterministic and lands the root on each downbeat", () => {
    const a = walkingBass(chords, { seed: 7 });
    const b = walkingBass(chords, { seed: 7 });
    expect(a).toEqual(b);
    expect(a).toHaveLength(chords.length * 4);
    // First note of the first chord is its bass root (C in octave 1 = MIDI 36).
    expect(a[0]?.start).toBe(0);
    expect(a[0]?.pitch).toBe(36);
  });

  it("does not overlap chords when beatsPerChord is fractional", () => {
    // 0.5-beat chords: one note each, each capped to 0.5 beats so note N ends
    // exactly where note N+1 (the next chord) begins — no overlap.
    const notes = walkingBass(chords, { beatsPerChord: 0.5, seed: 2 });
    expect(notes).toHaveLength(chords.length); // one note per (half-beat) chord
    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      if (!n) continue;
      expect(n.start).toBeCloseTo(i * 0.5, 9);
      expect(n.duration).toBeCloseTo(0.5, 9);
      const next = notes[i + 1];
      if (next) expect(n.start + n.duration).toBeLessThanOrEqual(next.start + 1e-9);
    }
  });
});

describe("transformNotes", () => {
  const base: GenNote[] = [
    { pitch: 60, start: 0, duration: 1, velocity: 100 },
    { pitch: 64, start: 1, duration: 1, velocity: 100 },
  ];

  it("transposes without mutating the input", () => {
    const out = transformNotes(base, "transpose", { semitones: 12 });
    expect(out.map((n) => n.pitch)).toEqual([72, 76]);
    expect(base[0]?.pitch).toBe(60); // unchanged
  });

  it("inverts around a pivot", () => {
    const out = transformNotes(base, "invert", { pivot: 60 });
    expect(out.map((n) => n.pitch)).toEqual([60, 56]);
  });

  it("retrogrades in time", () => {
    const out = transformNotes(base, "retrograde");
    expect(out.map((n) => n.start)).toEqual([0, 1]);
    expect(out.map((n) => n.pitch)).toEqual([64, 60]);
  });

  it("augments and diminishes time", () => {
    expect(transformNotes(base, "augment").map((n) => [n.start, n.duration])).toEqual([
      [0, 2],
      [2, 2],
    ]);
    expect(transformNotes(base, "diminish").map((n) => [n.start, n.duration])).toEqual([
      [0, 0.5],
      [0.5, 0.5],
    ]);
  });

  it("snaps to a scale", () => {
    const off: GenNote[] = [{ pitch: 61, start: 0, duration: 1 }];
    const out = transformNotes(off, "to_scale", { root: "C", scale: "major" });
    expect(out[0]?.pitch).toBe(60);
  });

  it("snaps to the nearest IN-RANGE scale tone (never off-scale after clamping)", () => {
    // Pitch 127 in C# pentatonic major: the raw nearest tone (128) is out of
    // range; clamping that to 127 would be off-scale. The nearest in-range
    // scale tone is 125.
    const top: GenNote[] = [{ pitch: 127, start: 0, duration: 1 }];
    const out = transformNotes(top, "to_scale", { root: "C#", scale: "pentatonic major" });
    expect(out[0]?.pitch).toBe(125);
  });

  it("humanizes deterministically for a seed", () => {
    const a = transformNotes(base, "humanize", { seed: 3 });
    const b = transformNotes(base, "humanize", { seed: 3 });
    expect(a).toEqual(b);
    // Durations are not jittered.
    expect(a.map((n) => n.duration)).toEqual([1, 1]);
  });
});
