/**
 * Pure note generators (Cycle C — Creative).
 *
 * These are I/O-free building blocks: Euclidean rhythms, chord progressions,
 * voice-led melodies, walking basses and note transforms. The MCP tools in
 * `src/tools/generators.ts` wrap them to write/read clips via the bridge.
 *
 * Kept deliberately separate from recipes (`src/recipes/`): recipes may later
 * call these, but the modules do not merge.
 */

export { euclid } from "./euclid.js";
export {
  type Chord,
  type ChordProgressionOptions,
  type ParsedKey,
  PROGRESSIONS,
  chordProgression,
  formatPitch,
  getScaleIntervals,
  midiFromName,
  octaveBaseMidi,
  parseKey,
  parseRoman,
  pitchClassFromName,
  pitchToNameOctave,
  resolveProgressionTokens,
  snapToScale,
} from "./theory.js";
export { type VoiceLedMelodyOptions, voiceLedMelody } from "./melody.js";
export { type WalkingBassOptions, walkingBass } from "./bass.js";
export { type TransformOp, type TransformOptions, transformNotes } from "./transform.js";
export { type GenNote, genNoteSchema, clampPitch, clampVelocity, sortNotes } from "./types.js";
export { type Rng, createRng } from "./prng.js";
