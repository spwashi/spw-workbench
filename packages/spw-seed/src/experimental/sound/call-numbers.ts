/**
 * Faceted acoustic call numbers (musical-sound.ts, the kernel): slotHash's five
 * slots read as Ranganathan's PMEST facets and played as a ~240 ms stamp.
 *
 *   word (P)     three scale degrees and a root
 *   concept (M)  the modal scale
 *   body (E)     a rhythmic cell, or a chord when the line is comma-joined
 *   scene (S)    room reflection and stereo pan
 *   mode (T)     spectral brightness
 *
 * Two lines that share a slot share that facet exactly, so compareCallNumbers
 * can place them umbral, penumbral or alien on the shelf.
 */

import { slotHash, type SlotHash } from '../../canonical/slot-hash'
import { readLine, type SlotReading } from '../../line/read'
import type { SlotKey } from '../../line/names'
import { MODAL_SCALES, MUSICAL_SOUND_SCHEMA, SCALE_CHOICES, levelToDb, type ModalScaleName } from './musical-sound'

const RHYTHM_CELLS: ReadonlyArray<{ name: string; ratios: readonly [number, number, number] }> = [
  { name: 'even', ratios: [0.33, 0.33, 0.34] },
  { name: 'long_short', ratios: [0.54, 0.23, 0.23] },
  { name: 'short_long', ratios: [0.23, 0.23, 0.54] },
  { name: 'syncopated', ratios: [0.25, 0.5, 0.25] },
  { name: 'dotted', ratios: [0.46, 0.18, 0.36] },
]

export type ApupaZone = 'umbral' | 'penumbral' | 'alien'

export interface CallNumberStamp {
  schema: typeof MUSICAL_SOUND_SCHEMA
  source: string
  hash: SlotHash
  /** Facet texts present on the line (word, concept, body, scene, mode). */
  facets: Record<SlotKey, string | null>
  /** P — Personality (word): 3 scale-degree indices + base root Hz. */
  degrees: readonly [number, number, number]
  rootHz: number
  /** M — Matter (<concept>): modal scale family. */
  scaleName: ModalScaleName
  /** E — Energy ({body}): rhythmic cell name, or 'chord' when comma-joined. */
  rhythmName: string
  durations: readonly [number, number, number]
  chordal: boolean
  /** S — Space ((scene)): room reflection mix [0, 0.45] and stereo pan [-0.75, 0.75]. */
  roomMix: number
  pan: number
  /** T — Time/Qualifier ([mode]): spectral brightness [0.25, 1.0]. */
  brightness: number
}

function pickIndex(unit: number, count: number): number {
  return Math.min(count - 1, Math.max(0, Math.floor(unit * count)))
}

/** Build a deterministic 5-facet PMEST acoustic call number from a Spw line. */
export function callNumberStamp(input: string | SlotReading, options: { seed?: string; totalSeconds?: number } = {}): CallNumberStamp {
  const reading = typeof input === 'string' ? readLine(input) : input
  const hash = slotHash(reading, { seed: options.seed })
  const total = options.totalSeconds ?? 0.24

  const facets: Record<SlotKey, string | null> = {
    word: reading.word.text || null,
    mode: reading.slots.mode ? reading.source.slice(reading.slots.mode.innerStart, reading.slots.mode.innerEnd).trim() : null,
    body: reading.slots.body ? reading.source.slice(reading.slots.body.innerStart, reading.slots.body.innerEnd).trim() : null,
    scene: reading.slots.scene ? reading.source.slice(reading.slots.scene.innerStart, reading.slots.scene.innerEnd).trim() : null,
    concept: reading.slots.concept ? reading.source.slice(reading.slots.concept.innerStart, reading.slots.concept.innerEnd).trim() : null,
  }

  const scaleName: ModalScaleName = hash.unit.concept !== null
    ? SCALE_CHOICES[pickIndex(hash.unit.concept, SCALE_CHOICES.length)]
    : 'fifths'
  const scale = MODAL_SCALES[scaleName]

  const roots = [261.63, 293.66, 329.63, 349.23, 392.0, 440.0]
  const uWord = hash.unit.word
  const rootHz = uWord !== null ? roots[pickIndex(uWord, roots.length)] : 329.63
  const degrees: [number, number, number] = uWord !== null
    ? [
        pickIndex((uWord * 7) % 1, scale.length),
        pickIndex((uWord * 13 + 0.37) % 1, scale.length),
        pickIndex((uWord * 29 + 0.71) % 1, scale.length),
      ]
    : [0, 1, 2]

  const chordal = reading.separator === ',' && reading.parts.length > 1
  const cell = hash.unit.body !== null ? RHYTHM_CELLS[pickIndex(hash.unit.body, RHYTHM_CELLS.length)] : RHYTHM_CELLS[0]
  const rhythmName = chordal ? 'chord' : cell.name
  const durations: [number, number, number] = chordal
    ? [total, total * 0.92, total * 0.85]
    : [total * cell.ratios[0], total * cell.ratios[1], total * cell.ratios[2]]

  const roomMix = hash.unit.scene !== null ? 0.12 + hash.unit.scene * 0.33 : 0.04
  const pan = hash.unit.scene !== null ? (hash.unit.scene * 1.5) - 0.75 : 0
  const brightness = hash.unit.mode !== null ? 0.3 + hash.unit.mode * 0.7 : 0.55

  return {
    schema: MUSICAL_SOUND_SCHEMA,
    source: reading.source,
    hash,
    facets,
    degrees,
    rootHz,
    scaleName,
    rhythmName,
    durations,
    chordal,
    roomMix,
    pan,
    brightness,
  }
}

export interface ApupaComparison {
  zone: ApupaZone
  sharedFacets: SlotKey[]
}

/** Classify shelf proximity between two call numbers (Ranganathan's APUPA: umbral, penumbral, alien). */
export function compareCallNumbers(a: CallNumberStamp, b: CallNumberStamp): ApupaComparison {
  const keys: SlotKey[] = ['word', 'concept', 'mode', 'scene', 'body']
  const sharedFacets = keys.filter((k) => a.facets[k] !== null && a.facets[k] === b.facets[k])
  if (sharedFacets.length >= 3 || (sharedFacets.includes('word') && sharedFacets.includes('concept'))) {
    return { zone: 'umbral', sharedFacets }
  }
  if (sharedFacets.length >= 1) {
    return { zone: 'penumbral', sharedFacets }
  }
  return { zone: 'alien', sharedFacets: [] }
}

/** Render a CallNumberStamp to mono PCM samples (~240 ms). */
export function renderCallNumberStamp(stamp: CallNumberStamp, sampleRate = 44100): Float32Array {
  const scale = MODAL_SCALES[stamp.scaleName]
  const totalSec = stamp.chordal
    ? stamp.durations[0] + 0.04
    : stamp.durations[0] + stamp.durations[1] + stamp.durations[2] + 0.03
  const out = new Float32Array(Math.max(1, Math.round(totalSec * sampleRate)))
  const nyquist = sampleRate / 2

  let cursorSec = 0
  for (let idx = 0; idx < 3; idx++) {
    const semi = scale[stamp.degrees[idx] % scale.length]
    const hz = stamp.rootHz * 2 ** (semi / 12)
    const dur = stamp.durations[idx]
    const startAt = Math.round((stamp.chordal ? idx * 0.012 : cursorSec) * sampleRate)
    const len = Math.max(1, Math.round(dur * sampleRate))
    const rise = Math.max(1, Math.round(0.002 * sampleRate))
    const fall = Math.min(len, Math.round(0.006 * sampleRate))

    for (let h = 1; h <= 5; h++) {
      const freq = hz * h
      if (freq >= nyquist) break
      const amp = h === 1 ? 1 : stamp.brightness ** h
      const decayRate = (4.2 + (1 - stamp.brightness) * 2.5 + h * 0.4) / len
      const w = (2 * Math.PI * freq) / sampleRate
      for (let i = 0; i < len && startAt + i < out.length; i++) {
        let env = Math.exp(-decayRate * i)
        if (i < rise) env *= i / rise
        if (i > len - fall) env *= (len - i) / fall
        out[startAt + i] += 0.35 * amp * env * Math.sin(w * i)
      }
    }
    if (!stamp.chordal) cursorSec += dur
  }

  // Room reflection comb filter controlled by (scene)
  if (stamp.roomMix > 0.05) {
    const delaySamples = Math.round(0.019 * sampleRate)
    for (let i = delaySamples; i < out.length; i++) {
      out[i] += out[i - delaySamples] * stamp.roomMix
    }
  }

  return levelToDb(out, -20)
}
