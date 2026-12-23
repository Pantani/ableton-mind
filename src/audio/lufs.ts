/**
 * Integrated loudness per ITU-R BS.1770-4 (no dependencies).
 *
 * Pipeline:
 *   1. K-weighting: a two-stage biquad cascade — stage 1 a high-shelf
 *      ("pre-filter"), stage 2 a high-pass ("RLB") — applied per channel.
 *   2. Mean-square power over 400 ms gating blocks with 75 % overlap
 *      (i.e. a 100 ms hop).
 *   3. Channel-weighted sum (L = R = 1.0; the LFE is excluded, but these tools
 *      only decode mono/stereo so all channels use weight 1.0).
 *   4. Two-stage gating: an absolute gate at −70 LUFS, then a relative gate at
 *      −10 LU below the loudness of the absolute-gated blocks.
 *
 * Also reports momentary (400 ms) and short-term (3 s) loudness maxima and the
 * sample / true peak in dBFS (true peak via 4× oversampling).
 *
 * K-weighting coefficient source
 * ------------------------------
 * The biquads are *not* hard-coded; they are designed for the file's actual
 * sample rate from the analog-prototype parameters (centre frequency, Q, gain)
 * given in the ITU-R BS.1770-4 reference implementation and reproduced in
 * pyloudnorm (Steinmetz & Reiss, "pyloudnorm", 2021) and the loudness-scanner
 * project. A bilinear transform (`K = tan(pi f0 / fs)`) maps them to the
 * discrete biquad. At fs = 48000 Hz this reproduces the normative reference
 * coefficients printed in BS.1770-4 Tables 1 & 2:
 *   stage 1: b = [ 1.53512485958697, -2.69169618940638,  1.19839281085285]
 *            a = [ 1.0,              -1.69065929318241,   0.73248077421585]
 *   stage 2: b = [ 1.0,              -2.0,                1.0             ]
 *            a = [ 1.0,              -1.99004745483398,   0.99007225036621]
 * The 48 kHz reference values are asserted in tests/audio.test.ts.
 */

/** Loudness reported below the measurement floor (silence / fully gated). */
export const LUFS_SILENCE = Number.NEGATIVE_INFINITY;

/** Typed error for inputs loudness analysis cannot (yet) handle. */
export class LoudnessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LoudnessError";
  }
}

/**
 * Maximum channel count for BS.1770 loudness. The channel-weighted sum here
 * assumes mono/stereo (all weights 1.0); surround weighting (Ls/Rs = 1.41, LFE
 * excluded) is not implemented, so >2 channels are rejected rather than scored
 * with the wrong summation.
 */
const MAX_LOUDNESS_CHANNELS = 2;

/** Absolute gate threshold (LUFS). */
const ABSOLUTE_GATE_LUFS = -70;
/** Relative gate offset (LU) below the absolute-gated loudness. */
const RELATIVE_GATE_LU = -10;
/** BS.1770 loudness offset constant. */
const LOUDNESS_OFFSET = -0.691;

export interface Biquad {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

export interface KWeightingCoefficients {
  stage1: Biquad;
  stage2: Biquad;
}

/**
 * Design the K-weighting biquad cascade for a given sample rate.
 *
 * Stage 1 — high-shelf pre-filter; Stage 2 — RLB high-pass. Parameters are the
 * ITU/pyloudnorm analog-prototype constants; see the module header.
 */
export function kWeightingCoefficients(sampleRate: number): KWeightingCoefficients {
  // Stage 1: high shelf.
  const s1f0 = 1681.9744509555319;
  const s1G = 3.999843853973347; // dB
  const s1Q = 0.7071752369554193;
  const k1 = Math.tan((Math.PI * s1f0) / sampleRate);
  const vh = 10 ** (s1G / 20);
  const vb = vh ** 0.4996667741545416;
  const a0s1 = 1 + k1 / s1Q + k1 * k1;
  const stage1: Biquad = {
    b0: (vh + (vb * k1) / s1Q + k1 * k1) / a0s1,
    b1: (2 * (k1 * k1 - vh)) / a0s1,
    b2: (vh - (vb * k1) / s1Q + k1 * k1) / a0s1,
    a1: (2 * (k1 * k1 - 1)) / a0s1,
    a2: (1 - k1 / s1Q + k1 * k1) / a0s1,
  };

  // Stage 2: high pass (unity passband; numerator stays [1, -2, 1]).
  const s2f0 = 38.13547087613982;
  const s2Q = 0.5003270373253953;
  const k2 = Math.tan((Math.PI * s2f0) / sampleRate);
  const a0s2 = 1 + k2 / s2Q + k2 * k2;
  const stage2: Biquad = {
    b0: 1,
    b1: -2,
    b2: 1,
    a1: (2 * (k2 * k2 - 1)) / a0s2,
    a2: (1 - k2 / s2Q + k2 * k2) / a0s2,
  };

  return { stage1, stage2 };
}

/** Apply one biquad (Direct Form I, transposed) to a copy of the signal. */
function applyBiquad(signal: Float64Array, bq: Biquad): Float64Array {
  const out = new Float64Array(signal.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < signal.length; i++) {
    const x0 = signal[i] as number;
    const y0 = bq.b0 * x0 + bq.b1 * x1 + bq.b2 * x2 - bq.a1 * y1 - bq.a2 * y2;
    out[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
  return out;
}

/** K-weight a single channel (both stages in series). */
export function kWeight(signal: Float32Array | Float64Array, sampleRate: number): Float64Array {
  const input = signal instanceof Float64Array ? signal : Float64Array.from(signal);
  const { stage1, stage2 } = kWeightingCoefficients(sampleRate);
  return applyBiquad(applyBiquad(input, stage1), stage2);
}

export interface LoudnessResult {
  /** Integrated loudness (LUFS), or {@link LUFS_SILENCE} if fully gated. */
  integratedLufs: number;
  /** Maximum momentary (400 ms) loudness, or {@link LUFS_SILENCE}. */
  momentaryMaxLufs: number;
  /** Maximum short-term (3 s) loudness, or {@link LUFS_SILENCE}. */
  shortTermMaxLufs: number;
  /** Sample peak (dBFS), or {@link LUFS_SILENCE} for pure silence. */
  samplePeakDbfs: number;
  /** True peak (dBFS, 4× oversampled), or {@link LUFS_SILENCE}. */
  truePeakDbfs: number;
  /** Count of 400 ms blocks that passed the absolute gate. */
  gatedBlockCount: number;
  /** Total number of 400 ms blocks analyzed. */
  totalBlockCount: number;
}

/** Per-channel mean-square of one block window [start, start+len). */
function blockPower(channel: Float64Array, start: number, len: number): number {
  let sum = 0;
  const end = start + len;
  for (let i = start; i < end; i++) {
    const v = channel[i] as number;
    sum += v * v;
  }
  return sum / len;
}

/** Loudness of a block from its per-channel mean-square powers (L=R=1.0). */
function blockLoudness(powers: number[]): number {
  let weighted = 0;
  for (const p of powers) weighted += p; // G_i = 1.0 for all
  if (weighted <= 0) return LUFS_SILENCE;
  return LOUDNESS_OFFSET + 10 * Math.log10(weighted);
}

/**
 * Sliding-window loudness maximum (momentary / short-term). `windowSec` is the
 * window length, stepped by 100 ms. Returns {@link LUFS_SILENCE} if no window
 * exceeds the absolute gate.
 */
function windowedMax(channels: Float64Array[], sampleRate: number, windowSec: number): number {
  const win = Math.max(1, Math.round(windowSec * sampleRate));
  const hop = Math.max(1, Math.round(0.1 * sampleRate));
  const frames = channels[0]?.length ?? 0;
  if (frames < win) return LUFS_SILENCE;
  let max = LUFS_SILENCE;
  for (let start = 0; start + win <= frames; start += hop) {
    const powers = channels.map((ch) => blockPower(ch, start, win));
    const l = blockLoudness(powers);
    if (l >= ABSOLUTE_GATE_LUFS && l > max) max = l;
  }
  return max;
}

/** Linear-amplitude peak across all channels; 0 if silent. */
function samplePeak(channels: Float64Array[]): number {
  let peak = 0;
  for (const ch of channels) {
    for (let i = 0; i < ch.length; i++) {
      const a = Math.abs(ch[i] as number);
      if (a > peak) peak = a;
    }
  }
  return peak;
}

// 4× oversampling polyphase FIR (windowed-sinc, 4 phases × 8 taps). Phase 0 is
// an identity tap; phases 1..3 interpolate the inter-sample peaks for true-peak.
const TP_TAPS = 8;
const TP_FACTOR = 4;

function buildTruePeakKernel(): Float64Array[] {
  const half = TP_TAPS / 2;
  const phases: Float64Array[] = [];
  for (let p = 0; p < TP_FACTOR; p++) {
    const frac = p / TP_FACTOR;
    const taps = new Float64Array(TP_TAPS);
    let sum = 0;
    for (let t = 0; t < TP_TAPS; t++) {
      // Position of tap t relative to the interpolation point.
      const x = t - half + 1 - frac;
      let s: number;
      if (Math.abs(x) < 1e-9) {
        s = 1;
      } else {
        const px = Math.PI * x;
        s = Math.sin(px) / px;
      }
      // Hann window across the tap span.
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * (t + 0.5)) / TP_TAPS);
      const h = s * w;
      taps[t] = h;
      sum += h;
    }
    // Normalize to unity DC gain so the identity phase stays ~1.
    for (let t = 0; t < TP_TAPS; t++) taps[t] = (taps[t] as number) / sum;
    phases.push(taps);
  }
  return phases;
}

const TRUE_PEAK_KERNEL = buildTruePeakKernel();

/** True peak (linear) across channels via 4× oversampling. */
function truePeak(channels: Float64Array[]): number {
  const half = TP_TAPS / 2;
  let peak = 0;
  for (const ch of channels) {
    const n = ch.length;
    for (let i = 0; i < n; i++) {
      for (let p = 0; p < TP_FACTOR; p++) {
        const taps = TRUE_PEAK_KERNEL[p] as Float64Array;
        let acc = 0;
        for (let t = 0; t < TP_TAPS; t++) {
          const idx = i + t - half + 1;
          if (idx >= 0 && idx < n) acc += (taps[t] as number) * (ch[idx] as number);
        }
        const a = Math.abs(acc);
        if (a > peak) peak = a;
      }
    }
  }
  return peak;
}

function toDbfs(linear: number): number {
  return linear > 0 ? 20 * Math.log10(linear) : LUFS_SILENCE;
}

export interface AnalyzeLoudnessInput {
  sampleRate: number;
  channels: Float32Array[];
}

/**
 * Compute integrated loudness and related measures for decoded audio.
 * Pure function — no I/O.
 */
export function analyzeLoudness(input: AnalyzeLoudnessInput): LoudnessResult {
  const { sampleRate, channels } = input;
  if (channels.length === 0) {
    throw new LoudnessError("analyzeLoudness: no channels");
  }
  if (channels.length > MAX_LOUDNESS_CHANNELS) {
    throw new LoudnessError(
      `analyzeLoudness: ${channels.length} channels unsupported; ` +
        `only mono/stereo (<= ${MAX_LOUDNESS_CHANNELS}) are channel-weighted correctly`,
    );
  }

  // K-weight every channel.
  const weighted = channels.map((ch) => kWeight(ch, sampleRate));
  const frames = weighted[0]?.length ?? 0;

  // 400 ms blocks, 75 % overlap → 100 ms hop. Clamp both to >= 1 sample: at a
  // tiny sample rate `Math.round(0.1 * sampleRate)` can be 0, which would make
  // the gating loop never advance (infinite loop).
  const blockLen = Math.max(1, Math.round(0.4 * sampleRate));
  const hop = Math.max(1, Math.round(0.1 * sampleRate));

  const blockPowers: number[][] = [];
  const blockLoudnessValues: number[] = [];
  if (frames >= blockLen) {
    for (let start = 0; start + blockLen <= frames; start += hop) {
      const powers = weighted.map((ch) => blockPower(ch, start, blockLen));
      blockPowers.push(powers);
      blockLoudnessValues.push(blockLoudness(powers));
    }
  }

  const totalBlockCount = blockLoudnessValues.length;

  // Absolute gate at −70 LUFS.
  const absIdx: number[] = [];
  for (let i = 0; i < totalBlockCount; i++) {
    if ((blockLoudnessValues[i] as number) >= ABSOLUTE_GATE_LUFS) absIdx.push(i);
  }

  let integratedLufs = LUFS_SILENCE;
  let gatedBlockCount = 0;
  if (absIdx.length > 0) {
    // Mean per-channel power over absolute-gated blocks → relative threshold.
    const chCount = weighted.length;
    const meanAbs = new Array<number>(chCount).fill(0);
    for (const i of absIdx) {
      const powers = blockPowers[i] as number[];
      for (let c = 0; c < chCount; c++) meanAbs[c] = (meanAbs[c] as number) + (powers[c] as number);
    }
    for (let c = 0; c < chCount; c++) meanAbs[c] = (meanAbs[c] as number) / absIdx.length;
    const relativeThreshold = blockLoudness(meanAbs) + RELATIVE_GATE_LU;

    // Relative gate: keep absolute-gated blocks at/above the relative threshold.
    const meanGated = new Array<number>(chCount).fill(0);
    for (const i of absIdx) {
      if ((blockLoudnessValues[i] as number) >= relativeThreshold) {
        const powers = blockPowers[i] as number[];
        for (let c = 0; c < chCount; c++) {
          meanGated[c] = (meanGated[c] as number) + (powers[c] as number);
        }
        gatedBlockCount++;
      }
    }
    if (gatedBlockCount > 0) {
      for (let c = 0; c < chCount; c++) meanGated[c] = (meanGated[c] as number) / gatedBlockCount;
      integratedLufs = blockLoudness(meanGated);
    }
  }

  // Peaks are measured on the unweighted signal.
  const unweighted = channelsAsF64(channels);
  const peakLinear = samplePeak(unweighted);
  const tpLinear = truePeak(unweighted);

  return {
    integratedLufs,
    momentaryMaxLufs: windowedMax(weighted, sampleRate, 0.4),
    shortTermMaxLufs: windowedMax(weighted, sampleRate, 3),
    samplePeakDbfs: toDbfs(peakLinear),
    truePeakDbfs: toDbfs(tpLinear),
    gatedBlockCount,
    totalBlockCount,
  };
}

/** Peaks are measured on the *unweighted* signal; coerce to Float64Array. */
function channelsAsF64(channels: Float32Array[]): Float64Array[] {
  return channels.map((ch) => Float64Array.from(ch));
}
