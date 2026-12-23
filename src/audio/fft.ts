/**
 * Iterative radix-2 Cooley–Tukey FFT (no dependencies).
 *
 * In-place, decimation-in-time, with an explicit bit-reversal permutation.
 * Input length must be a power of two. Real-input callers use {@link rfftMagnitude}.
 */

/** True when `n` is a positive power of two. */
export function isPowerOfTwo(n: number): boolean {
  return n > 0 && (n & (n - 1)) === 0;
}

/** Next power of two >= n (n >= 1). */
export function nextPowerOfTwo(n: number): number {
  if (n < 1) return 1;
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

/**
 * In-place complex FFT. `re`/`im` are modified. `inverse` performs the IFFT
 * (with 1/N scaling). Length must be a power of two.
 */
export function fft(re: Float64Array, im: Float64Array, inverse = false): void {
  const n = re.length;
  if (im.length !== n) {
    throw new Error("fft: re and im must have the same length");
  }
  if (!isPowerOfTwo(n)) {
    throw new Error(`fft: length ${n} is not a power of two`);
  }
  if (n === 1) return;

  // Bit-reversal permutation.
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; (j & bit) !== 0; bit >>= 1) {
      j &= ~bit;
    }
    j |= bit;
    if (i < j) {
      const tr = re[i] as number;
      re[i] = re[j] as number;
      re[j] = tr;
      const ti = im[i] as number;
      im[i] = im[j] as number;
      im[j] = ti;
    }
  }

  const sign = inverse ? 1 : -1;
  // Butterfly stages: len = 2, 4, 8, ... , n.
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const theta = (sign * 2 * Math.PI) / len;
    const wReal = Math.cos(theta);
    const wImag = Math.sin(theta);
    for (let start = 0; start < n; start += len) {
      let curReal = 1;
      let curImag = 0;
      for (let k = 0; k < half; k++) {
        const i0 = start + k;
        const i1 = i0 + half;
        const aRe = re[i0] as number;
        const aIm = im[i0] as number;
        const bRe = re[i1] as number;
        const bIm = im[i1] as number;
        // t = w * b
        const tRe = curReal * bRe - curImag * bIm;
        const tIm = curReal * bIm + curImag * bRe;
        re[i0] = aRe + tRe;
        im[i0] = aIm + tIm;
        re[i1] = aRe - tRe;
        im[i1] = aIm - tIm;
        // advance twiddle: cur *= w
        const nextReal = curReal * wReal - curImag * wImag;
        curImag = curReal * wImag + curImag * wReal;
        curReal = nextReal;
      }
    }
  }

  if (inverse) {
    const invN = 1 / n;
    for (let i = 0; i < n; i++) {
      re[i] = (re[i] as number) * invN;
      im[i] = (im[i] as number) * invN;
    }
  }
}

/**
 * Magnitude spectrum of a real input. Returns `n/2 + 1` bins (DC .. Nyquist).
 * The input is copied; `n` must be a power of two.
 */
export function rfftMagnitude(signal: Float64Array | Float32Array): Float64Array {
  const n = signal.length;
  if (!isPowerOfTwo(n)) {
    throw new Error(`rfftMagnitude: length ${n} is not a power of two`);
  }
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = signal[i] as number;
  fft(re, im, false);
  const bins = n / 2 + 1;
  const mag = new Float64Array(bins);
  for (let i = 0; i < bins; i++) {
    const r = re[i] as number;
    const m = im[i] as number;
    mag[i] = Math.hypot(r, m);
  }
  return mag;
}
