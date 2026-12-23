/**
 * MCP tools — offline audio preview (PLAN.md §7, Cycle D).
 *
 * Lets an LLM "hear/see" an audio result without a Live bounce path yet: the
 * source is an existing `.wav` file on disk. This also sets up the future
 * Live-bounce preview path (bounce → wav → these tools).
 *
 *   - `audio_analyze`     → ITU-R BS.1770-4 integrated loudness + peaks.
 *   - `audio_spectrogram` → a PNG spectrogram (MCP ImageContent) + metadata.
 *
 * Both tools are read-only and pure (no bridge, no network). They only read a
 * local `.wav` file whose path is validated first.
 *
 * Intended toolset: **`audio`** (see `ALL_TOOLSETS` in `src/tools/index.ts`).
 * The orchestrator registers `AUDIO_TOOLS` under that toolset.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";

import { z } from "zod";

import { analyzeLoudness } from "../audio/lufs.js";
import { renderSpectrogram } from "../audio/spectrogram.js";
import { DEFAULT_WAV_LIMITS, type DecodedWav, decodeWav, toMono } from "../audio/wav.js";
import { defineTool, withContent } from "../server/define-tool.js";

/** Hard cap on the on-disk file we are willing to read into memory. */
const MAX_FILE_BYTES = DEFAULT_WAV_LIMITS.maxDataBytes + 1024 * 1024; // payload + header slack

/**
 * Validate a user-supplied path and load+decode the WAV.
 * Path safety: must be an existing regular local file ending in `.wav`; any
 * URL-like path (containing `://`) is rejected — these tools never touch the
 * network.
 */
function loadWav(rawPath: string): { path: string; decoded: DecodedWav } {
  if (typeof rawPath !== "string" || rawPath.trim() === "") {
    throw new Error("path is required");
  }
  if (rawPath.includes("://")) {
    throw new Error("network/URL paths are not allowed; pass a local .wav file path");
  }
  const path = isAbsolute(rawPath) ? rawPath : resolve(rawPath);
  if (!path.toLowerCase().endsWith(".wav")) {
    throw new Error("only .wav files are supported");
  }
  if (!existsSync(path)) {
    throw new Error(`file not found: ${path}`);
  }
  const st = statSync(path);
  if (!st.isFile()) {
    throw new Error(`not a regular file: ${path}`);
  }
  if (st.size > MAX_FILE_BYTES) {
    throw new Error(`file too large: ${st.size} bytes exceeds ${MAX_FILE_BYTES} bytes`);
  }
  const buf = readFileSync(path);
  const decoded = decodeWav(buf);
  return { path, decoded };
}

/** JSON cannot carry ±Infinity: map non-finite loudness/peak to null. */
function finiteOrNull(value: number, digits = 2): number | null {
  if (!Number.isFinite(value)) return null;
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

// ----- audio_analyze ---------------------------------------------------------

const analyzeInput = z.object({
  path: z.string().describe("Absolute or relative path to an existing .wav file (local only)."),
});

const analyzeOutput = z.object({
  ok: z.literal(true),
  verified: z.literal(true),
  path: z.string(),
  sampleRate: z.number().int().positive(),
  channels: z.number().int().positive(),
  frames: z.number().int().nonnegative(),
  durationSec: z.number().nonnegative(),
  bitDepth: z.number().int().positive(),
  encoding: z.enum(["int", "float"]),
  /** Integrated loudness (LUFS); null when fully gated / silent. */
  integratedLufs: z.number().nullable(),
  /** Max momentary (400 ms) loudness (LUFS); null if none. */
  momentaryMaxLufs: z.number().nullable(),
  /** Max short-term (3 s) loudness (LUFS); null if none. */
  shortTermMaxLufs: z.number().nullable(),
  /** Sample peak (dBFS); null for pure silence. */
  samplePeakDbfs: z.number().nullable(),
  /** True peak (dBFS, 4× oversampled); null for pure silence. */
  truePeakDbfs: z.number().nullable(),
  gatedBlockCount: z.number().int().nonnegative(),
  totalBlockCount: z.number().int().nonnegative(),
});

export const audioAnalyzeTool = defineTool({
  name: "audio_analyze",
  description:
    "Analyze an existing .wav file for integrated loudness (LUFS, ITU-R BS.1770-4) plus " +
    "momentary/short-term maxima and sample/true peak in dBFS. Read-only and offline; pass a " +
    "local .wav path. Returns the loudness and peak figures so you can check how loud a " +
    "bounced/rendered result is before sharing it.",
  input: analyzeInput,
  output: analyzeOutput,
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  handler: async (input) => {
    const { path, decoded } = loadWav(input.path);
    const loud = analyzeLoudness({ sampleRate: decoded.sampleRate, channels: decoded.samples });
    return {
      ok: true as const,
      verified: true as const,
      path,
      sampleRate: decoded.sampleRate,
      channels: decoded.channels,
      frames: decoded.frames,
      durationSec: Math.round(decoded.duration * 1000) / 1000,
      bitDepth: decoded.bitsPerSample,
      encoding: decoded.encoding,
      integratedLufs: finiteOrNull(loud.integratedLufs),
      momentaryMaxLufs: finiteOrNull(loud.momentaryMaxLufs),
      shortTermMaxLufs: finiteOrNull(loud.shortTermMaxLufs),
      samplePeakDbfs: finiteOrNull(loud.samplePeakDbfs),
      truePeakDbfs: finiteOrNull(loud.truePeakDbfs),
      gatedBlockCount: loud.gatedBlockCount,
      totalBlockCount: loud.totalBlockCount,
    };
  },
});

// ----- audio_spectrogram -----------------------------------------------------

const spectrogramInput = z.object({
  path: z.string().describe("Absolute or relative path to an existing .wav file (local only)."),
  fftSize: z.number().int().optional().describe("FFT size (power of two). Default 1024."),
  hop: z.number().int().positive().optional().describe("Hop size in samples. Default fftSize/4."),
  maxWidth: z
    .number()
    .int()
    .positive()
    .optional()
    .describe("Maximum image width in pixels (columns pooled to fit). Default 1024."),
  dbFloor: z
    .number()
    .optional()
    .describe("dB floor for color mapping (quieter = darker). Default -100."),
});

const spectrogramOutput = z.object({
  ok: z.literal(true),
  verified: z.literal(true),
  path: z.string(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  sampleRate: z.number().int().positive(),
  fftSize: z.number().int().positive(),
  hop: z.number().int().positive(),
  mimeType: z.literal("image/png"),
});

export const audioSpectrogramTool = defineTool({
  name: "audio_spectrogram",
  description:
    "Render a spectrogram PNG of an existing .wav file (time on X, frequency on Y) so the model " +
    "can visually inspect an audio result. Returns the image as MCP image content plus structured " +
    "{width,height,sampleRate,fftSize,hop}. Read-only and offline; pass a local .wav path.",
  input: spectrogramInput,
  output: spectrogramOutput,
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  handler: async (input) => {
    const { path, decoded } = loadWav(input.path);
    if (input.fftSize !== undefined) {
      if (input.fftSize < 2 || (input.fftSize & (input.fftSize - 1)) !== 0) {
        throw new Error(`fftSize ${input.fftSize} must be a power of two >= 2`);
      }
    }
    const mono = toMono(decoded);
    const image = renderSpectrogram(mono, decoded.sampleRate, {
      fftSize: input.fftSize,
      hop: input.hop,
      maxWidth: input.maxWidth,
      dbFloor: input.dbFloor,
    });
    return withContent(
      {
        ok: true as const,
        verified: true as const,
        path,
        width: image.width,
        height: image.height,
        sampleRate: image.sampleRate,
        fftSize: image.fftSize,
        hop: image.hop,
        mimeType: "image/png" as const,
      },
      [{ type: "image", data: image.png.toString("base64"), mimeType: "image/png" }],
    );
  },
});

/**
 * Audio-preview tools. Intended toolset: **`audio`**. The orchestrator wires
 * these into `TOOL_REGISTRY` in `src/tools/index.ts` under that toolset.
 */
export const AUDIO_TOOLS = [audioAnalyzeTool, audioSpectrogramTool] as const;
