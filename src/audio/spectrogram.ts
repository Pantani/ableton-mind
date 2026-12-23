/**
 * STFT spectrogram → hand-rolled PNG (no dependencies).
 *
 * Pipeline: Hann-windowed STFT → magnitude → dB → clamp to a dB floor →
 * normalize → perceptual colormap → 8-bit truecolor PNG, encoded by hand
 * (IHDR + a single deflated IDAT of filter-type-0 scanlines + IEND, each chunk
 * CRC32-checked). Time runs along X, frequency up Y (low frequencies at the
 * bottom).
 *
 * Only `node:zlib` is used, for the IDAT deflate.
 */

import { Buffer } from "node:buffer";
import { deflateSync } from "node:zlib";

import { fft } from "./fft.js";

/**
 * Upper bound on FFT size. 2^15 gives sub-1.5 Hz resolution at 48 kHz — ample
 * for a preview — while keeping per-frame bin arrays bounded. Larger requests
 * are rejected before any allocation.
 */
export const MAX_FFT_SIZE = 1 << 15; // 32768

/**
 * Ceiling on the Float64 analysis storage retained while rendering: the
 * magnitude matrix (frames × bins) plus the dB columns (frames × height), at 8
 * bytes each. A pathological fftSize/hop combination (e.g. fftSize=16384,
 * hop=1 over a 1 s/48 kHz file) would otherwise allocate multiple GiB BEFORE
 * the `maxWidth` pooling (which only bounds the OUTPUT image). We reject such a
 * request up front instead. 1 GiB keeps a full-length (600 s) default-fftSize
 * spectrogram working while blocking the multi-GiB cases.
 */
export const MAX_SPECTROGRAM_ANALYSIS_BYTES = 1024 * 1024 * 1024; // 1 GiB

/**
 * Hard ceiling on the FRAME COUNT, independent of the byte projection. A tiny
 * fftSize (e.g. 2) with hop=1 keeps per-frame arrays small enough to slip under
 * {@link MAX_SPECTROGRAM_ANALYSIS_BYTES} while still producing tens of millions
 * of frames — each a separate typed array whose object overhead the byte
 * projection ignores, which would exhaust memory and block the event loop. The
 * output image is pooled to `maxWidth` columns regardless, so no legitimate
 * preview needs this many frames: a 600 s / 48 kHz file at the default hop is
 * ~112k frames, well under this cap; the pathological hop=1 cases are rejected.
 */
export const MAX_SPECTROGRAM_FRAMES = 1 << 20; // 1,048,576

const BYTES_PER_F64 = 8;

export interface SpectrogramOptions {
  /** FFT size (power of two). Default 1024. */
  fftSize?: number;
  /** Hop size in samples. Default fftSize / 4. */
  hop?: number;
  /** Maximum output width in pixels (columns are pooled to fit). Default 1024. */
  maxWidth?: number;
  /** dB floor for clamping (values below map to the darkest color). Default −100. */
  dbFloor?: number;
}

export interface SpectrogramMatrix {
  /** magnitudes[frame][bin], bin 0..fftSize/2 (DC..Nyquist). */
  magnitudes: Float64Array[];
  /** Number of frequency bins per frame (fftSize/2 + 1). */
  bins: number;
  /** Hz per bin (sampleRate / fftSize). */
  binHz: number;
  fftSize: number;
  hop: number;
  sampleRate: number;
}

/** Hann window of length n (periodic). */
function hannWindow(n: number): Float64Array {
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  }
  return w;
}

/**
 * Compute the STFT magnitude matrix of a mono signal. Pure — no PNG encoding.
 */
export function spectrogramMatrix(
  mono: Float32Array | Float64Array,
  sampleRate: number,
  opts: SpectrogramOptions = {},
): SpectrogramMatrix {
  const fftSize = opts.fftSize ?? 1024;
  if (fftSize < 2 || (fftSize & (fftSize - 1)) !== 0) {
    throw new Error(`spectrogramMatrix: fftSize ${fftSize} must be a power of two >= 2`);
  }
  if (fftSize > MAX_FFT_SIZE) {
    throw new Error(`spectrogramMatrix: fftSize ${fftSize} exceeds the max of ${MAX_FFT_SIZE}`);
  }
  // Default hop (fftSize/4) must stay a positive integer so that fftSize=2
  // (→ 0.5) still yields a valid hop of 1.
  const hop = opts.hop ?? Math.max(1, Math.floor(fftSize / 4));
  if (hop < 1) throw new Error(`spectrogramMatrix: hop ${hop} must be >= 1`);

  const bins = fftSize / 2 + 1;
  const binHz = sampleRate / fftSize;
  const n = mono.length;

  // Bound the retained analysis storage BEFORE allocating any frame. Compute
  // the frame count arithmetically (mirrors the loop below) so an oversized
  // request is rejected rather than allocated. The height dimension (fftSize/2)
  // covers the dB columns renderSpectrogram retains in parallel.
  const lastStart = Math.max(0, n - fftSize);
  const frameCount = lastStart === 0 ? 1 : Math.floor(lastStart / hop) + 1;
  // Bound the frame count first: a small fftSize with a tiny hop can keep the
  // byte projection low while generating a ruinous number of frame arrays.
  if (frameCount > MAX_SPECTROGRAM_FRAMES) {
    throw new Error(
      `spectrogramMatrix: ${frameCount} frames exceed the max of ${MAX_SPECTROGRAM_FRAMES} ` +
        `(hop ${hop} is too small for a ${n}-sample signal); use a larger hop or fftSize`,
    );
  }
  const projectedBytes = frameCount * (bins + fftSize / 2) * BYTES_PER_F64;
  if (projectedBytes > MAX_SPECTROGRAM_ANALYSIS_BYTES) {
    throw new Error(
      `spectrogramMatrix: projected analysis storage ${projectedBytes} bytes ` +
        `(${frameCount} frames × ${fftSize} fftSize) exceeds the ` +
        `${MAX_SPECTROGRAM_ANALYSIS_BYTES}-byte limit; use a larger hop or smaller fftSize`,
    );
  }

  const window = hannWindow(fftSize);

  const magnitudes: Float64Array[] = [];
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);

  // `lastStart` (computed above) is the last frame start so the window still
  // fits; always emit at least one frame.
  for (let start = 0; start <= lastStart; start += hop) {
    im.fill(0);
    for (let i = 0; i < fftSize; i++) {
      const idx = start + i;
      const s = idx < n ? (mono[idx] as number) : 0;
      re[i] = s * (window[i] as number);
    }
    fft(re, im, false);
    const mag = new Float64Array(bins);
    for (let b = 0; b < bins; b++) {
      mag[b] = Math.hypot(re[b] as number, im[b] as number);
    }
    magnitudes.push(mag);
    if (lastStart === 0) break; // signal shorter than one frame → single frame
  }

  return { magnitudes, bins, binHz, fftSize, hop, sampleRate };
}

/** Index of the frequency bin with the greatest average magnitude. */
export function dominantBin(matrix: SpectrogramMatrix): number {
  const sums = new Float64Array(matrix.bins);
  for (const frame of matrix.magnitudes) {
    for (let b = 0; b < matrix.bins; b++) sums[b] = (sums[b] as number) + (frame[b] as number);
  }
  let best = 0;
  let bestVal = -1;
  for (let b = 0; b < matrix.bins; b++) {
    const v = sums[b] as number;
    if (v > bestVal) {
      bestVal = v;
      best = b;
    }
  }
  return best;
}

// ---- perceptual colormap ("magma"-like black→purple→red→orange→yellow) ------

interface Rgb {
  r: number;
  g: number;
  b: number;
}

const COLORMAP_ANCHORS: Rgb[] = [
  { r: 0, g: 0, b: 4 },
  { r: 40, g: 11, b: 84 },
  { r: 101, g: 21, b: 110 },
  { r: 159, g: 42, b: 99 },
  { r: 212, g: 72, b: 66 },
  { r: 245, g: 125, b: 21 },
  { r: 250, g: 193, b: 39 },
  { r: 252, g: 255, b: 164 },
];

/** Map t in [0,1] to an RGB triple through the perceptual anchors. */
function colormap(t: number): Rgb {
  const clamped = t < 0 ? 0 : t > 1 ? 1 : t;
  const segments = COLORMAP_ANCHORS.length - 1;
  const scaled = clamped * segments;
  const i = Math.min(segments - 1, Math.floor(scaled));
  const frac = scaled - i;
  const a = COLORMAP_ANCHORS[i] as Rgb;
  const b = COLORMAP_ANCHORS[i + 1] as Rgb;
  return {
    r: Math.round(a.r + (b.r - a.r) * frac),
    g: Math.round(a.g + (b.g - a.g) * frac),
    b: Math.round(a.b + (b.b - a.b) * frac),
  };
}

export interface SpectrogramImage {
  png: Buffer;
  width: number;
  height: number;
  fftSize: number;
  hop: number;
  sampleRate: number;
}

/**
 * Render a spectrogram matrix to an 8-bit truecolor PNG.
 * Columns beyond `maxWidth` are max-pooled; frequency (Y) uses all fftSize/2 bins.
 */
export function renderSpectrogram(
  mono: Float32Array | Float64Array,
  sampleRate: number,
  opts: SpectrogramOptions = {},
): SpectrogramImage {
  const matrix = spectrogramMatrix(mono, sampleRate, opts);
  const dbFloor = opts.dbFloor ?? -100;
  const maxWidth = opts.maxWidth ?? 1024;

  const frames = matrix.magnitudes.length;
  // Height: drop the Nyquist bin for an even power-of-two-ish height.
  const height = matrix.fftSize / 2;
  const width = Math.min(frames, maxWidth);

  // Convert to clamped dB and track the global max for normalization.
  const dbCols: Float64Array[] = new Array(frames);
  let maxDb = Number.NEGATIVE_INFINITY;
  for (let f = 0; f < frames; f++) {
    const src = matrix.magnitudes[f] as Float64Array;
    const col = new Float64Array(height);
    for (let b = 0; b < height; b++) {
      const mag = src[b] as number;
      const db = mag > 0 ? 20 * Math.log10(mag) : dbFloor;
      const clamped = db < dbFloor ? dbFloor : db;
      col[b] = clamped;
      if (clamped > maxDb) maxDb = clamped;
    }
    dbCols[f] = col;
  }
  if (!Number.isFinite(maxDb)) maxDb = 0;
  const range = maxDb - dbFloor || 1;

  // Pool source frames into output columns (max-pool so peaks survive).
  // Row-major RGB pixel buffer.
  const rgb = Buffer.alloc(width * height * 3);
  for (let x = 0; x < width; x++) {
    const f0 = Math.floor((x * frames) / width);
    const f1 = Math.max(f0 + 1, Math.floor(((x + 1) * frames) / width));
    for (let b = 0; b < height; b++) {
      let maxVal = Number.NEGATIVE_INFINITY;
      for (let f = f0; f < f1 && f < frames; f++) {
        const v = (dbCols[f] as Float64Array)[b] as number;
        if (v > maxVal) maxVal = v;
      }
      const norm = (maxVal - dbFloor) / range;
      const { r, g, b: bl } = colormap(norm);
      // Flip Y: low frequency (bin 0) at the bottom row.
      const y = height - 1 - b;
      const p = (y * width + x) * 3;
      rgb[p] = r;
      rgb[p + 1] = g;
      rgb[p + 2] = bl;
    }
  }

  const png = encodePng(rgb, width, height);
  return { png, width, height, fftSize: matrix.fftSize, hop: matrix.hop, sampleRate };
}

// ---- hand-rolled PNG encoder (8-bit truecolor, color type 2) ----------------

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = (CRC_TABLE[(c ^ (buf[i] as number)) & 0xff] as number) ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, "ascii");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([length, typeBuf, data, crc]);
}

/** Encode a row-major RGB buffer as an 8-bit truecolor PNG. */
export function encodePng(rgb: Buffer, width: number, height: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: truecolor RGB
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  // Raw image data: each scanline prefixed with filter type byte 0 (None).
  const stride = width * 3;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rawOffset = y * (stride + 1);
    raw[rawOffset] = 0; // filter: None
    rgb.copy(raw, rawOffset + 1, y * stride, y * stride + stride);
  }
  const idatData = deflateSync(raw);

  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idatData),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}
