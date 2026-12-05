/**
 * Musical projections of a Spw line, beside the structural voices (pair-sound,
 * modal-sound, wayfind-sound). Three experiments share this kernel:
 *
 *   call-numbers.ts    Faceted acoustic call numbers: slotHash's five slots
 *                      (word, concept, body, scene, mode) on five musical axes
 *                      (melodic cell, modal scale, rhythm, room and azimuth,
 *                      brightness), with Ranganathan's APUPA shelf proximity
 *                      (umbral, penumbral, alien) for ~240 ms rail scrubbing.
 *   seam-cantus.ts     The polyphonic seam (navigation.spw ^"art_music"): a
 *                      comma list as a chord, a semicolon sequence in turn, a
 *                      movement (~>) as a glide, over a depth-0 cantus firmus
 *                      that an outline and the whole line share.
 *   solfege-palace.ts  Spw solfege: (operator × wall × edge) as one-syllable
 *                      vocables through a two-formant vocal tract; and an
 *                      acoustic memory palace (#:domain › #>anchor › ^frame ›
 *                      keys) whose masked pegs become rests for recall.
 *
 * The kernel holds what they share: the schema id, the modal scales, one
 * leveller and one word hash. Pure arithmetic on numbers; deterministic;
 * browser-safe. Experimental (spw.musical-sound/1); nobody has listened.
 */

import { fnv1a, levelRms, PEAK_CEILING } from './signal'

export const MUSICAL_SOUND_SCHEMA = 'spw.musical-sound/1' as const

export type ModalScaleName = 'lydian' | 'dorian' | 'mixolydian' | 'pentatonic' | 'hijaz' | 'whole_tone' | 'fifths'

export const MODAL_SCALES: Readonly<Record<ModalScaleName, readonly number[]>> = Object.freeze({
  lydian: Object.freeze([0, 2, 4, 6, 7, 9, 11, 12]),
  dorian: Object.freeze([0, 2, 3, 5, 7, 9, 10, 12]),
  mixolydian: Object.freeze([0, 2, 4, 5, 7, 9, 10, 12]),
  pentatonic: Object.freeze([0, 2, 4, 7, 9, 12, 14, 16]),
  hijaz: Object.freeze([0, 1, 4, 5, 7, 8, 11, 12]),
  whole_tone: Object.freeze([0, 2, 4, 6, 8, 10, 12, 14]),
  fifths: Object.freeze([0, 7, 12, 19, 24]),
})

/** The scales a hash may pick; fifths is kept for a line with no concept. */
export const SCALE_CHOICES: readonly ModalScaleName[] = ['lydian', 'dorian', 'mixolydian', 'pentatonic', 'hijaz', 'whole_tone']

/** Scale samples to an RMS level in dB of full scale, holding the peak under music's ceiling. */
export function levelToDb(samples: Float32Array, targetDb = -20): Float32Array {
  return levelRms(samples, targetDb, PEAK_CEILING.music)
}

/** FNV-1a of a word, unmixed, reduced to an index below `mod`. */
export function hashWordToIndex(word: string, mod: number): number {
  return fnv1a(word) % mod
}
