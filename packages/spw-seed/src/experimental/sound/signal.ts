/**
 * The arithmetic every voice shares: a word's hash and a level.
 *
 * Each voice used to carry its own copy (pair-sound, wayfind-sound, modal-sound,
 * musical-sound and spw hear). They differ only in what a voice chooses: the
 * hash's starting basis, whether its bits are mixed, and how much headroom a
 * level keeps under full scale. Those choices stay with each voice, named.
 */

import { rms } from './measure'

/** The FNV-1a 32-bit offset basis. */
export const FNV_BASIS = 0x811c9dc5

/** FNV-1a over a string's UTF-16 code units, as an unsigned 32-bit number. */
export function fnv1a(text: string, basis: number = FNV_BASIS): number {
  let h = basis
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/**
 * FNV-1a with its bits mixed afterwards. Multiplication only carries upward,
 * so plain FNV-1a's low bits see only the low bits of each character; a voice
 * that reads a small remainder of the hash (a label's timbre, a contour rung)
 * mixes the high bits down first.
 */
export function mixedFnv1a(text: string, basis: number = FNV_BASIS): number {
  let h = fnv1a(text, basis)
  h ^= h >>> 15
  h = Math.imul(h, 0x2c1b3c6d)
  h ^= h >>> 12
  return h >>> 0
}

/**
 * Headroom under full scale for each kind of material. A short click may come
 * nearest the edge; layered music keeps a little more; speech decoded from
 * another program keeps the most, since its peaks are not ours to shape.
 */
export const PEAK_CEILING = Object.freeze({ click: 0.99, music: 0.98, speech: 0.95 })

/**
 * Scale samples in place to an RMS level in dB of full scale. A level that
 * would push the peak past the ceiling is lowered to the ceiling instead, so
 * the sound is the quieter for it and never clips. Silence is left as it is.
 */
export function levelRms(samples: Float32Array, targetDb: number, ceiling: number): Float32Array {
  const now = rms(samples)
  if (now <= 0) return samples
  let scale = 10 ** (targetDb / 20) / now
  let peak = 0
  for (const x of samples) peak = Math.max(peak, Math.abs(x))
  if (peak * scale > ceiling) scale = ceiling / peak
  for (let i = 0; i < samples.length; i++) samples[i] *= scale
  return samples
}
