/**
 * Cycle D — offline audio preview: WAV decode, FFT, LUFS (BS.1770-4),
 * hand-rolled PNG spectrogram, and the `audio_*` MCP tools.
 */

import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { fft, isPowerOfTwo, rfftMagnitude } from "../src/audio/fft.js";
import {
  type Biquad,
  LoudnessError,
  analyzeLoudness,
  kWeightingCoefficients,
} from "../src/audio/lufs.js";
import {
  MAX_FFT_SIZE,
  MAX_SPECTROGRAM_FRAMES,
  dominantBin,
  renderSpectrogram,
  spectrogramMatrix,
} from "../src/audio/spectrogram.js";
import { WavDecodeError, decodeWav, toMono } from "../src/audio/wav.js";
import { isToolResult } from "../src/server/define-tool.js";
import { AUDIO_TOOLS, audioAnalyzeTool, audioSpectrogramTool } from "../src/tools/audio.js";

// ---- tiny hand-written 16-bit PCM WAV encoder (test fixture) ----------------

function encodeWav16(channels: Float32Array[], sampleRate: number): Buffer {
  const numCh = channels.length;
  const frames = channels[0]?.length ?? 0;
  const blockAlign = numCh * 2;
  const dataSize = frames * blockAlign;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8, "ascii");
  buf.write("fmt ", 12, "ascii");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(numCh, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * blockAlign, 28);
  buf.writeUInt16LE(blockAlign, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36, "ascii");
  buf.writeUInt32LE(dataSize, 40);
  let o = 44;
  for (let f = 0; f < frames; f++) {
    for (let c = 0; c < numCh; c++) {
      const raw = channels[c]?.[f] ?? 0;
      const s = Math.max(-1, Math.min(1, raw));
      buf.writeInt16LE(Math.round(s * 32767), o);
      o += 2;
    }
  }
  return buf;
}

function makeSine(freq: number, sampleRate: number, seconds: number, peak: number): Float32Array {
  const n = Math.round(sampleRate * seconds);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = peak * Math.sin((2 * Math.PI * freq * i) / sampleRate);
  return out;
}

/** Magnitude |H(e^{jw})| of a biquad at frequency `f`. */
function biquadMag(bq: Biquad, f: number, fs: number): number {
  const w = (2 * Math.PI * f) / fs;
  const numRe = bq.b0 + bq.b1 * Math.cos(w) + bq.b2 * Math.cos(2 * w);
  const numIm = -(bq.b1 * Math.sin(w) + bq.b2 * Math.sin(2 * w));
  const denRe = 1 + bq.a1 * Math.cos(w) + bq.a2 * Math.cos(2 * w);
  const denIm = -(bq.a1 * Math.sin(w) + bq.a2 * Math.sin(2 * w));
  return Math.hypot(numRe, numIm) / Math.hypot(denRe, denIm);
}

const tmpDir = mkdtempSync(join(tmpdir(), "ableton-mind-audio-"));
const SR = 48000;
const fakeCtx = {} as never;

afterAll(() => {
  // Temp files live under os.tmpdir(); OS cleanup handles them.
});

// ---- FFT --------------------------------------------------------------------

describe("fft", () => {
  it("recognizes powers of two", () => {
    expect(isPowerOfTwo(1)).toBe(true);
    expect(isPowerOfTwo(1024)).toBe(true);
    expect(isPowerOfTwo(3)).toBe(false);
    expect(isPowerOfTwo(0)).toBe(false);
  });

  it("transforms a DC signal to a single bin", () => {
    const re = Float64Array.from([1, 1, 1, 1, 1, 1, 1, 1]);
    const im = new Float64Array(8);
    fft(re, im, false);
    expect(re[0]).toBeCloseTo(8, 9);
    for (let i = 1; i < 8; i++) {
      expect(Math.hypot(re[i] as number, im[i] as number)).toBeCloseTo(0, 9);
    }
  });

  it("transforms an impulse to a flat magnitude spectrum", () => {
    const re = new Float64Array(8);
    re[0] = 1;
    const im = new Float64Array(8);
    fft(re, im, false);
    for (let i = 0; i < 8; i++) {
      expect(Math.hypot(re[i] as number, im[i] as number)).toBeCloseTo(1, 9);
    }
  });

  it("locates a pure cosine at its bin", () => {
    const n = 16;
    const k = 2;
    const sig = new Float64Array(n);
    for (let i = 0; i < n; i++) sig[i] = Math.cos((2 * Math.PI * k * i) / n);
    const mag = rfftMagnitude(sig);
    // Peak magnitude at bin k, value n/2 for a unit cosine.
    expect(mag[k]).toBeCloseTo(n / 2, 6);
    expect(mag[1]).toBeCloseTo(0, 6);
    expect(mag[3]).toBeCloseTo(0, 6);
  });

  it("round-trips via the inverse transform", () => {
    const n = 32;
    const re0 = new Float64Array(n);
    const im0 = new Float64Array(n);
    for (let i = 0; i < n; i++) re0[i] = Math.sin(i) + 0.5 * Math.cos(2 * i);
    const re = Float64Array.from(re0);
    const im = Float64Array.from(im0);
    fft(re, im, false);
    fft(re, im, true);
    for (let i = 0; i < n; i++) expect(re[i]).toBeCloseTo(re0[i] as number, 9);
  });

  it("rejects non-power-of-two lengths", () => {
    expect(() => fft(new Float64Array(3), new Float64Array(3))).toThrow();
  });
});

// ---- WAV decode -------------------------------------------------------------

describe("decodeWav", () => {
  it("round-trips a stereo 16-bit file", () => {
    const left = makeSine(1000, SR, 0.1, 0.5);
    const right = makeSine(2000, SR, 0.1, 0.25);
    const wav = encodeWav16([left, right], SR);
    const decoded = decodeWav(wav);
    expect(decoded.sampleRate).toBe(SR);
    expect(decoded.channels).toBe(2);
    expect(decoded.frames).toBe(left.length);
    expect(decoded.bitsPerSample).toBe(16);
    expect(decoded.encoding).toBe("int");
    // 16-bit quantization error is < 1/32768.
    expect(decoded.samples[0]?.[10]).toBeCloseTo(left[10] as number, 3);
  });

  it("rejects non-RIFF data", () => {
    expect(() => decodeWav(Buffer.from("not a wav file at all"))).toThrow(WavDecodeError);
  });

  it("rejects a compressed/unsupported format tag", () => {
    const wav = encodeWav16([makeSine(1000, SR, 0.05, 0.5)], SR);
    wav.writeUInt16LE(0x0011, 20); // IMA ADPCM
    expect(() => decodeWav(wav)).toThrow(WavDecodeError);
  });

  it("enforces the duration cap", () => {
    const wav = encodeWav16([makeSine(100, 8000, 0.05, 0.5)], 8000);
    expect(() => decodeWav(wav, { maxDurationSec: 0.01, maxDataBytes: 1 << 30 })).toThrow(
      WavDecodeError,
    );
  });

  it("rejects a data chunk that declares more bytes than are present (truncated)", () => {
    const wav = encodeWav16([makeSine(100, 8000, 0.01, 0.5)], 8000);
    // Inflate the declared data-chunk size (UInt32LE at offset 40) past EOF.
    wav.writeUInt32LE(wav.readUInt32LE(40) + 1000, 40);
    expect(() => decodeWav(wav)).toThrow(WavDecodeError);
    expect(() => decodeWav(wav)).toThrow(/truncated/);
  });

  it("rejects a blockAlign that disagrees with channels × bytesPerSample", () => {
    // Mono 16-bit file (blockAlign = 2), then patch the channel count to a huge
    // value so blockAlign(2) !== channels(65535) × bytesPerSample(2). Without
    // the guard this would project a ~12.5 GB sample allocation.
    const wav = encodeWav16([makeSine(100, 8000, 0.01, 0.5)], 8000);
    wav.writeUInt16LE(65535, 22); // fmt.channels
    expect(() => decodeWav(wav)).toThrow(WavDecodeError);
    expect(() => decodeWav(wav)).toThrow(/blockAlign/);
  });

  it("rejects a truncated 'fmt ' chunk even when the data chunk comes first", () => {
    // Layout: complete `data` chunk, then a `fmt ` chunk that DECLARES 32 bytes
    // but only 16 are present before EOF. Clamping the fmt size with Math.min
    // would accept the truncated header; it must be rejected.
    const buf = Buffer.alloc(48);
    buf.write("RIFF", 0, "ascii");
    buf.writeUInt32LE(40, 4); // 48 − 8
    buf.write("WAVE", 8, "ascii");
    // data chunk first: 4-byte payload (2 mono 16-bit frames).
    buf.write("data", 12, "ascii");
    buf.writeUInt32LE(4, 16);
    // 4 payload bytes at 20..23 (left as zero silence).
    // fmt chunk declaring 32 bytes but carrying only 16 (reaches EOF at 48).
    buf.write("fmt ", 24, "ascii");
    buf.writeUInt32LE(32, 28); // DECLARED 32 — truncated
    buf.writeUInt16LE(1, 32); // PCM
    buf.writeUInt16LE(1, 34); // mono
    buf.writeUInt32LE(8000, 36); // sampleRate
    buf.writeUInt32LE(16000, 40); // byteRate
    buf.writeUInt16LE(2, 44); // blockAlign
    buf.writeUInt16LE(16, 46); // bitsPerSample
    expect(() => decodeWav(buf)).toThrow(WavDecodeError);
    expect(() => decodeWav(buf)).toThrow(/truncated/);
  });

  it("bounds the Float32 allocation, not just the on-disk payload", () => {
    // 4 mono 16-bit frames: 8 bytes on disk, but 4 × Float32 = 16 bytes decoded.
    // With a 12-byte cap the on-disk payload (8) passes while the real Float32
    // allocation (16) must be rejected.
    const wav = encodeWav16([new Float32Array([0.1, -0.2, 0.3, -0.4])], 8000);
    expect(() => decodeWav(wav, { maxDurationSec: 600, maxDataBytes: 12 })).toThrow(
      /decoded sample data 16 bytes exceeds/,
    );
    // The same file decodes fine under the default (generous) limits.
    expect(decodeWav(wav).frames).toBe(4);
  });
});

// ---- LUFS (BS.1770-4) -------------------------------------------------------

describe("kWeightingCoefficients", () => {
  it("reproduces the normative 48 kHz reference coefficients", () => {
    const { stage1, stage2 } = kWeightingCoefficients(48000);
    // BS.1770-4 Tables 1 & 2.
    expect(stage1.b0).toBeCloseTo(1.53512485958697, 6);
    expect(stage1.b1).toBeCloseTo(-2.69169618940638, 6);
    expect(stage1.b2).toBeCloseTo(1.19839281085285, 6);
    expect(stage1.a1).toBeCloseTo(-1.69065929318241, 6);
    expect(stage1.a2).toBeCloseTo(0.73248077421585, 6);
    expect(stage2.b0).toBeCloseTo(1.0, 9);
    expect(stage2.b1).toBeCloseTo(-2.0, 9);
    expect(stage2.b2).toBeCloseTo(1.0, 9);
    expect(stage2.a1).toBeCloseTo(-1.99004745483398, 6);
    expect(stage2.a2).toBeCloseTo(0.99007225036621, 6);
  });
});

describe("analyzeLoudness", () => {
  it("matches the analytic integrated loudness of a 1 kHz sine (±0.5 LU)", () => {
    const peak = 0.1; // -20 dBFS (peak-referenced)
    const sine = makeSine(1000, SR, 2, peak);
    const result = analyzeLoudness({ sampleRate: SR, channels: [sine] });

    // Analytic steady-state: mean-square of K-weighted sine = gain^2 * peak^2/2.
    const { stage1, stage2 } = kWeightingCoefficients(SR);
    const gain = biquadMag(stage1, 1000, SR) * biquadMag(stage2, 1000, SR);
    const expected = -0.691 + 10 * Math.log10((gain * gain * (peak * peak)) / 2);

    expect(result.integratedLufs).toBeGreaterThan(-70);
    expect(result.integratedLufs).toBeCloseTo(expected, 1); // within 0.05 LU, well under 0.5
    expect(Math.abs(result.integratedLufs - expected)).toBeLessThan(0.5);
    // Sample peak of a 0.1 peak sine ≈ -20 dBFS.
    expect(result.samplePeakDbfs).toBeCloseTo(-20, 0);
    expect(result.truePeakDbfs).toBeGreaterThanOrEqual(result.samplePeakDbfs - 0.01);
    expect(result.gatedBlockCount).toBeGreaterThan(0);
  });

  it("gates silence to the -Infinity sentinel", () => {
    const silence = new Float32Array(SR * 1); // 1 s of zeros
    const result = analyzeLoudness({ sampleRate: SR, channels: [silence] });
    expect(result.integratedLufs).toBe(Number.NEGATIVE_INFINITY);
    expect(result.momentaryMaxLufs).toBe(Number.NEGATIVE_INFINITY);
    expect(result.samplePeakDbfs).toBe(Number.NEGATIVE_INFINITY);
    expect(result.gatedBlockCount).toBe(0);
  });

  it("rejects more than two channels (surround weighting unimplemented)", () => {
    const mk = () => makeSine(1000, SR, 0.5, 0.1);
    expect(() => analyzeLoudness({ sampleRate: SR, channels: [mk(), mk(), mk()] })).toThrow(
      LoudnessError,
    );
    // Mono and stereo still work.
    expect(() => analyzeLoudness({ sampleRate: SR, channels: [mk()] })).not.toThrow();
    expect(() => analyzeLoudness({ sampleRate: SR, channels: [mk(), mk()] })).not.toThrow();
  });

  it("does not hang at a tiny sample rate (gating hop clamped to >= 1)", () => {
    // sampleRate=4 → unclamped hop = round(0.1*4) = 0, which would make the
    // gating loop never advance. The clamp keeps it finite.
    const tiny = Float32Array.from([0.5, -0.5, 0.5, -0.5, 0.5, -0.5, 0.5, -0.5]);
    const result = analyzeLoudness({ sampleRate: 4, channels: [tiny] });
    expect(Number.isFinite(result.totalBlockCount)).toBe(true);
    expect(result.totalBlockCount).toBeGreaterThan(0);
  });
});

// ---- spectrogram + PNG ------------------------------------------------------

describe("spectrogram", () => {
  it("puts a 1 kHz sine's energy in the matching frequency bin", () => {
    const sine = makeSine(1000, SR, 0.5, 0.8);
    const matrix = spectrogramMatrix(sine, SR, { fftSize: 1024 });
    const bin = dominantBin(matrix);
    const freq = bin * matrix.binHz;
    expect(freq).toBeGreaterThan(1000 - matrix.binHz);
    expect(freq).toBeLessThan(1000 + matrix.binHz);
  });

  it("uses a positive integer default hop so fftSize=2 works without an explicit hop", () => {
    const sig = Float32Array.from([1, -1, 1, -1, 1, -1, 1, -1]);
    const matrix = spectrogramMatrix(sig, SR, { fftSize: 2 });
    expect(matrix.hop).toBe(1); // floor(2/4)=0 would be invalid; clamped to 1
    expect(matrix.fftSize).toBe(2);
    expect(matrix.magnitudes.length).toBeGreaterThan(0);
  });

  it("rejects an oversized analysis request before allocating frames", () => {
    // fftSize=16384, hop=1 over 1 s/48 kHz → ~31.6k frames × ~8k bins would
    // allocate multiple GiB. The bound rejects it instead.
    const oneSecond = new Float32Array(SR);
    expect(() => spectrogramMatrix(oneSecond, SR, { fftSize: 16384, hop: 1 })).toThrow(
      /analysis storage/,
    );
  });

  it("rejects an fftSize beyond the maximum", () => {
    const sig = new Float32Array(1024);
    expect(() => spectrogramMatrix(sig, SR, { fftSize: MAX_FFT_SIZE * 2 })).toThrow(/max/);
  });

  it("rejects a frame count beyond the cap even when bytes stay small", () => {
    // fftSize=2, hop=1: per-frame arrays are tiny so the byte projection stays
    // low, but the frame count itself would be ruinous. The frame cap rejects it
    // before allocating ~1M+ typed arrays.
    const huge = new Float32Array(MAX_SPECTROGRAM_FRAMES + 3);
    expect(() => spectrogramMatrix(huge, SR, { fftSize: 2, hop: 1 })).toThrow(/frames exceed/);
  });

  it("encodes a valid PNG with the requested dimensions", () => {
    const sine = makeSine(1000, SR, 0.5, 0.8);
    const img = renderSpectrogram(sine, SR, { fftSize: 1024, maxWidth: 256 });
    const png = img.png;
    // PNG signature.
    expect(Array.from(png.subarray(0, 8))).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    // First chunk must be IHDR.
    expect(png.toString("ascii", 12, 16)).toBe("IHDR");
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20);
    expect(width).toBe(img.width);
    expect(height).toBe(img.height);
    expect(height).toBe(512); // fftSize/2
    expect(width).toBeLessThanOrEqual(256);
    expect(png[24]).toBe(8); // bit depth
    expect(png[25]).toBe(2); // truecolor
    // Ends with IEND.
    expect(png.toString("ascii", png.length - 8, png.length - 4)).toBe("IEND");
  });
});

// ---- audio_* MCP tools ------------------------------------------------------

describe("audio tools", () => {
  it("exports exactly the two audio tools", () => {
    expect(AUDIO_TOOLS.map((t) => t.name)).toEqual(["audio_analyze", "audio_spectrogram"]);
    for (const t of AUDIO_TOOLS) {
      expect(t.annotations).toMatchObject({
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      });
    }
  });

  it("audio_analyze reports loudness for a sine file", async () => {
    const path = join(tmpDir, "sine.wav");
    writeFileSync(path, encodeWav16([makeSine(1000, SR, 1, 0.1)], SR));
    const out = await audioAnalyzeTool.handler({ path }, fakeCtx);
    expect(out.ok).toBe(true);
    expect(out.sampleRate).toBe(SR);
    expect(out.channels).toBe(1);
    expect(typeof out.integratedLufs).toBe("number");
    expect(out.integratedLufs as number).toBeGreaterThan(-70);
    expect(out.integratedLufs as number).toBeLessThan(0);
  });

  it("audio_analyze returns null loudness for silence", async () => {
    const path = join(tmpDir, "silence.wav");
    writeFileSync(path, encodeWav16([new Float32Array(SR)], SR));
    const out = await audioAnalyzeTool.handler({ path }, fakeCtx);
    expect(out.integratedLufs).toBeNull();
    expect(out.samplePeakDbfs).toBeNull();
  });

  it("audio_spectrogram returns image content plus structured metadata", async () => {
    const path = join(tmpDir, "spec.wav");
    writeFileSync(path, encodeWav16([makeSine(1000, SR, 0.5, 0.8)], SR));
    const result = await audioSpectrogramTool.handler({ path, maxWidth: 128 }, fakeCtx);
    expect(isToolResult(result)).toBe(true);
    if (!isToolResult(result)) throw new Error("expected a ToolResult");
    expect(result.content).toHaveLength(1);
    const block = result.content[0];
    expect(block?.type).toBe("image");
    if (block?.type !== "image") throw new Error("expected image content");
    expect(block.mimeType).toBe("image/png");
    const png = Buffer.from(block.data, "base64");
    expect(Array.from(png.subarray(0, 8))).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    const out = result.output as { width: number; height: number; fftSize: number };
    expect(png.readUInt32BE(16)).toBe(out.width);
    expect(png.readUInt32BE(20)).toBe(out.height);
    expect(out.fftSize).toBe(1024);
  });

  it("rejects non-wav and url-like paths", async () => {
    await expect(audioAnalyzeTool.handler({ path: "/etc/hosts" }, fakeCtx)).rejects.toThrow();
    await expect(
      audioAnalyzeTool.handler({ path: "https://example.com/a.wav" }, fakeCtx),
    ).rejects.toThrow(/network|url/i);
  });

  it("toMono averages channels", () => {
    const decoded = decodeWav(
      encodeWav16([Float32Array.from([0.5, 0.5]), Float32Array.from([-0.5, 0.1])], SR),
    );
    const mono = toMono(decoded);
    expect(mono[0]).toBeCloseTo(0, 3);
    expect(mono[1]).toBeCloseTo(0.3, 3);
  });
});
