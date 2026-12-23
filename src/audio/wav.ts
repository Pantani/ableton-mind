/**
 * Hand-rolled RIFF/WAVE PCM decoder (no dependencies).
 *
 * Supports:
 *   - 16-bit, 24-bit, 32-bit signed integer PCM (`WAVE_FORMAT_PCM`, 0x0001)
 *   - 32-bit IEEE float PCM (`WAVE_FORMAT_IEEE_FLOAT`, 0x0003)
 *   - `WAVE_FORMAT_EXTENSIBLE` (0xFFFE) whose SubFormat GUID resolves to one of
 *     the above
 *   - mono / stereo / N channels, any sample rate
 *
 * Compressed / non-PCM formats (ADPCM, µ-law, MP3-in-WAV, …) are rejected with
 * a typed {@link WavDecodeError}. Malformed headers (bad RIFF/WAVE magic, missing
 * `fmt `/`data`, truncated payloads) are likewise rejected.
 *
 * Decoded samples are returned as one `Float32Array` per channel, each value in
 * the nominal range [-1, 1) (integer formats) or whatever the float payload
 * carried (clamping is the caller's job).
 */

import type { Buffer } from "node:buffer";

/** Typed error for every decode failure, so callers can branch on it. */
export class WavDecodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WavDecodeError";
  }
}

export interface DecodedWav {
  /** Samples per second, as declared in the `fmt ` chunk. */
  sampleRate: number;
  /** Number of channels. */
  channels: number;
  /** One Float32Array per channel; all the same length (frames). */
  samples: Float32Array[];
  /** Frames per channel (== samples[i].length). */
  frames: number;
  /** Bits per sample of the source payload (16, 24 or 32). */
  bitsPerSample: number;
  /** `"int"` or `"float"` — the decoded source payload encoding. */
  encoding: "int" | "float";
  /** Duration in seconds (frames / sampleRate). */
  duration: number;
}

/** Sane decode bounds — refuse anything beyond these before allocating. */
export interface WavDecodeLimits {
  /** Maximum duration in seconds. Default: 600 (10 min). */
  maxDurationSec: number;
  /** Maximum decoded PCM payload in bytes. Default: 256 MiB. */
  maxDataBytes: number;
}

export const DEFAULT_WAV_LIMITS: WavDecodeLimits = {
  maxDurationSec: 600,
  maxDataBytes: 256 * 1024 * 1024,
};

const WAVE_FORMAT_PCM = 0x0001;
const WAVE_FORMAT_IEEE_FLOAT = 0x0003;
const WAVE_FORMAT_EXTENSIBLE = 0xfffe;

interface FmtChunk {
  formatTag: number;
  channels: number;
  sampleRate: number;
  bitsPerSample: number;
  blockAlign: number;
}

function readTag(buf: Buffer, offset: number): string {
  return buf.toString("ascii", offset, offset + 4);
}

/**
 * Locate a top-level chunk by its 4-char id. Returns the chunk's DECLARED
 * payload size alongside how many bytes are actually present after the header,
 * so callers can reject a truncated chunk instead of silently shortening it.
 */
function findChunk(
  buf: Buffer,
  id: string,
): { dataOffset: number; declaredSize: number; availableSize: number } | undefined {
  // Chunks start after "RIFF"(4) + size(4) + "WAVE"(4) = offset 12.
  let offset = 12;
  const end = buf.length;
  while (offset + 8 <= end) {
    const chunkId = readTag(buf, offset);
    const chunkSize = buf.readUInt32LE(offset + 4);
    const dataOffset = offset + 8;
    if (chunkId === id) {
      return { dataOffset, declaredSize: chunkSize, availableSize: end - dataOffset };
    }
    // Chunks are word-aligned: a chunk with an odd size is padded by one byte.
    const advance = chunkSize + (chunkSize % 2);
    offset = dataOffset + advance;
  }
  return undefined;
}

function parseFmt(buf: Buffer, dataOffset: number, dataSize: number): FmtChunk {
  if (dataSize < 16) {
    throw new WavDecodeError("fmt chunk too small (need at least 16 bytes)");
  }
  let formatTag = buf.readUInt16LE(dataOffset);
  const channels = buf.readUInt16LE(dataOffset + 2);
  const sampleRate = buf.readUInt32LE(dataOffset + 4);
  const blockAlign = buf.readUInt16LE(dataOffset + 12);
  const bitsPerSample = buf.readUInt16LE(dataOffset + 14);

  if (formatTag === WAVE_FORMAT_EXTENSIBLE) {
    if (dataSize < 40) {
      throw new WavDecodeError("WAVE_FORMAT_EXTENSIBLE fmt chunk too small (need 40 bytes)");
    }
    // The real format code is the first 2 bytes of the 16-byte SubFormat GUID,
    // which sits at fmt-data offset 24 (16 base + cbSize2 + validBits2 + mask4).
    formatTag = buf.readUInt16LE(dataOffset + 24);
  }

  return { formatTag, channels, sampleRate, bitsPerSample, blockAlign };
}

/**
 * Decode a RIFF/WAVE PCM buffer.
 *
 * @throws {WavDecodeError} on malformed, non-PCM, compressed or oversized input.
 */
export function decodeWav(input: Buffer, limits: WavDecodeLimits = DEFAULT_WAV_LIMITS): DecodedWav {
  if (input.length < 12) {
    throw new WavDecodeError("file too small to be a WAV");
  }
  if (readTag(input, 0) !== "RIFF") {
    throw new WavDecodeError("not a RIFF file (missing 'RIFF' magic)");
  }
  if (readTag(input, 8) !== "WAVE") {
    throw new WavDecodeError("not a WAVE file (missing 'WAVE' form type)");
  }

  const fmtSpan = findChunk(input, "fmt ");
  if (!fmtSpan) {
    throw new WavDecodeError("missing 'fmt ' chunk");
  }
  // Reject a 'fmt ' chunk that declares more bytes than the file actually holds
  // (e.g. declares 32 but only 16 are present before EOF). Clamping with
  // Math.min would silently accept the truncated header; mirror the 'data'
  // truncation guard instead. parseFmt then validates the minimum declared size.
  if (fmtSpan.declaredSize > fmtSpan.availableSize) {
    throw new WavDecodeError(
      `'fmt ' chunk declares ${fmtSpan.declaredSize} bytes but only ${fmtSpan.availableSize} are present (truncated file)`,
    );
  }
  const fmt = parseFmt(input, fmtSpan.dataOffset, fmtSpan.declaredSize);

  if (fmt.formatTag !== WAVE_FORMAT_PCM && fmt.formatTag !== WAVE_FORMAT_IEEE_FLOAT) {
    const tag = fmt.formatTag.toString(16);
    throw new WavDecodeError(
      `unsupported/compressed WAV format 0x${tag} (only PCM int and 32-bit IEEE float supported)`,
    );
  }
  if (fmt.channels < 1) {
    throw new WavDecodeError(`invalid channel count ${fmt.channels}`);
  }
  if (fmt.sampleRate < 1) {
    throw new WavDecodeError(`invalid sample rate ${fmt.sampleRate}`);
  }

  const encoding: "int" | "float" = fmt.formatTag === WAVE_FORMAT_IEEE_FLOAT ? "float" : "int";
  if (encoding === "float" && fmt.bitsPerSample !== 32) {
    throw new WavDecodeError(
      `unsupported float bit depth ${fmt.bitsPerSample} (only 32-bit float supported)`,
    );
  }
  if (encoding === "int" && ![16, 24, 32].includes(fmt.bitsPerSample)) {
    throw new WavDecodeError(
      `unsupported integer bit depth ${fmt.bitsPerSample} (only 16/24/32-bit supported)`,
    );
  }

  const bytesPerSample = fmt.bitsPerSample / 8;
  const expectedBlockAlign = bytesPerSample * fmt.channels;
  // A declared blockAlign that disagrees with channels × bytesPerSample is
  // malformed: it would desync the per-frame stride from the payload and (with
  // a too-small value) inflate the frame count into a huge allocation. A
  // declared 0 is tolerated and recomputed, as some encoders omit it.
  if (fmt.blockAlign > 0 && fmt.blockAlign !== expectedBlockAlign) {
    throw new WavDecodeError(
      `invalid blockAlign ${fmt.blockAlign}: expected channels(${fmt.channels}) × ` +
        `bytesPerSample(${bytesPerSample}) = ${expectedBlockAlign}`,
    );
  }
  const blockAlign = fmt.blockAlign > 0 ? fmt.blockAlign : expectedBlockAlign;

  const dataSpan = findChunk(input, "data");
  if (!dataSpan) {
    throw new WavDecodeError("missing 'data' chunk");
  }
  // Reject a data chunk that declares more payload than the file actually
  // holds — otherwise a truncated file would decode to a silently shortened
  // recording and still report success. (A word-align pad byte past EOF is
  // fine: it is not part of the declared payload.)
  if (dataSpan.declaredSize > dataSpan.availableSize) {
    throw new WavDecodeError(
      `data chunk declares ${dataSpan.declaredSize} bytes but only ${dataSpan.availableSize} are present (truncated file)`,
    );
  }
  const dataSize = dataSpan.declaredSize;
  if (dataSize > limits.maxDataBytes) {
    throw new WavDecodeError(
      `PCM payload ${dataSize} bytes exceeds limit of ${limits.maxDataBytes} bytes`,
    );
  }

  const frames = Math.floor(dataSize / blockAlign);
  const duration = frames / fmt.sampleRate;
  if (duration > limits.maxDurationSec) {
    throw new WavDecodeError(
      `decoded duration ${duration.toFixed(1)}s exceeds limit of ${limits.maxDurationSec}s`,
    );
  }

  // Validate the ACTUAL decoded allocation BEFORE allocating the sample arrays.
  // Samples are stored as Float32 (4 bytes each), which for sub-32-bit PCM is
  // LARGER than the on-disk payload — an 8-byte 16-bit payload expands to a
  // 16-byte Float32Array — so bounding the input size (dataSize, checked above)
  // is not enough. Bound `totalSamples × Float32Array.BYTES_PER_ELEMENT`, the
  // real memory the decoder is about to request.
  const totalSamples = frames * fmt.channels;
  const decodedBytes = totalSamples * Float32Array.BYTES_PER_ELEMENT;
  if (decodedBytes > limits.maxDataBytes) {
    throw new WavDecodeError(
      `decoded sample data ${decodedBytes} bytes exceeds limit of ${limits.maxDataBytes} bytes`,
    );
  }

  const samples: Float32Array[] = [];
  for (let c = 0; c < fmt.channels; c++) {
    samples.push(new Float32Array(frames));
  }

  const base = dataSpan.dataOffset;
  for (let f = 0; f < frames; f++) {
    const frameOffset = base + f * blockAlign;
    for (let c = 0; c < fmt.channels; c++) {
      const o = frameOffset + c * bytesPerSample;
      const channel = samples[c] as Float32Array;
      channel[f] = readSample(input, o, fmt.bitsPerSample, encoding);
    }
  }

  return {
    sampleRate: fmt.sampleRate,
    channels: fmt.channels,
    samples,
    frames,
    bitsPerSample: fmt.bitsPerSample,
    encoding,
    duration,
  };
}

const INT16_SCALE = 1 / 32768;
const INT24_SCALE = 1 / 8388608;
const INT32_SCALE = 1 / 2147483648;

function readSample(
  buf: Buffer,
  offset: number,
  bitsPerSample: number,
  encoding: "int" | "float",
): number {
  if (encoding === "float") {
    return buf.readFloatLE(offset);
  }
  switch (bitsPerSample) {
    case 16:
      return buf.readInt16LE(offset) * INT16_SCALE;
    case 24: {
      const b0 = buf[offset] as number;
      const b1 = buf[offset + 1] as number;
      const b2 = buf[offset + 2] as number;
      let val = b0 | (b1 << 8) | (b2 << 16);
      // Sign-extend the 24-bit value into a 32-bit int.
      if ((val & 0x800000) !== 0) val |= ~0xffffff;
      return val * INT24_SCALE;
    }
    case 32:
      return buf.readInt32LE(offset) * INT32_SCALE;
    default:
      // Unreachable — validated in decodeWav.
      throw new WavDecodeError(`unsupported bit depth ${bitsPerSample}`);
  }
}

/** Downmix all channels to a single mono Float32Array by averaging. */
export function toMono(decoded: DecodedWav): Float32Array {
  if (decoded.channels === 1) {
    return decoded.samples[0] as Float32Array;
  }
  const { frames, channels, samples } = decoded;
  const mono = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let sum = 0;
    for (let c = 0; c < channels; c++) {
      sum += (samples[c] as Float32Array)[f] as number;
    }
    mono[f] = sum / channels;
  }
  return mono;
}
