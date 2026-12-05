/**
 * A third voice for the brace sound (=voice[wayfind]), built from the channel
 * separation of docs/theory/spw/wayfinding.spw after the 2026-11-30 listening.
 *
 * One part of the structure per dial:
 *
 *   kind       material — mode ratios plus a brief physical excitation burst
 *              (mallet tap for { } wood bar, crisp pluck for [ ] string,
 *              thump for ( ) membrane, crystalline ping for < > glass).
 *   edge       action + contour — an open is struck and glides upward (+3 st),
 *              ringing out; a close glides downward (-3 st) and is damped hard
 *              (2.8x) so its energy stops crisply. Direction is audible inside
 *              one click without holding earlier pitches in memory.
 *   depth      medium — a 1-pole low-pass filter whose cutoff drops with depth
 *              (open air at depth 0, one wall, two walls...) while keeping
 *              energy inside 300–3,000 Hz for small speakers.
 *   label      a 1-to-3 note phrase over a 15-rung ladder derived from the
 *              whole label (first letter, interior/vowel hash, final+length
 *              hash), so single-letter edits like cat vs cut and shared ends
 *              like thursday vs topography sound distinct. Open plays phrase
 *              then strike; close plays strike then phrase backward.
 *   span       optional echo (%echo in the ear line): a multi-line open carries
 *              a quieter repeat whose lag grows monotonically with span up to
 *              a ceiling; a one-line pair carries none.
 *   unpaired   a rough inharmonic partial (settings.rough) that interrupts.
 *   level      RMS-levelled to %level (default -24 dB) with peak headroom.
 *
 * Pure arithmetic on numbers; deterministic (seeded PRNG for excitation); no
 * audio interface is touched.
 */

import type { BraceKind } from '../pair-labels'
import { rms } from './measure'
import { MODAL_LEVEL_DB, type Texture } from './modal-sound'
import type { PairClick, PairSoundSettings } from './pair-sound'

export type WayfindKind = BraceKind | '<'
export type ExcitationKind = 'mallet' | 'pluck' | 'thump' | 'ping'

export interface WayfindTexture extends Texture {
  excitation: ExcitationKind
  /** Length of the onset excitation burst in seconds. */
  excitationSeconds: number
  /** Relative mix of the onset excitation burst. */
  excitationMix: number
  /** Low-pass cutoff of the excitation burst in hertz. */
  excitationCutoff: number
}

export const WAYFIND_TEXTURES: Readonly<Record<WayfindKind, WayfindTexture>> = Object.freeze({
  // Free-free wood bar: mallet tap + inharmonic bar modes.
  '{': Object.freeze({
    name: 'bar',
    ratios: Object.freeze([1, 2.756, 5.404, 8.933]),
    strengths: Object.freeze([0.35, 1, 0.75, 0.35]),
    damping: 0.3,
    excitation: 'mallet',
    excitationSeconds: 0.0028,
    excitationMix: 0.42,
    excitationCutoff: 2400,
  }),
  // Plucked string: crisp pluck + harmonic series.
  '[': Object.freeze({
    name: 'string',
    ratios: Object.freeze([1, 2, 3, 4, 5, 6]),
    strengths: Object.freeze([0.45, 0.95, 0.9, 0.7, 0.5, 0.35]),
    damping: 0.45,
    excitation: 'pluck',
    excitationSeconds: 0.0018,
    excitationMix: 0.38,
    excitationCutoff: 4800,
  }),
  // Circular membrane: low-mid thump + Bessel modes.
  '(': Object.freeze({
    name: 'membrane',
    ratios: Object.freeze([1, 1.594, 2.136, 2.296, 2.653, 2.918]),
    strengths: Object.freeze([1, 0.85, 0.65, 0.5, 0.4, 0.3]),
    damping: 1.5,
    excitation: 'thump',
    excitationSeconds: 0.004,
    excitationMix: 0.5,
    excitationCutoff: 1100,
  }),
  // Angle capsule / glass chime: crystalline ping + bell modes.
  '<': Object.freeze({
    name: 'glass',
    ratios: Object.freeze([1, 2.0, 2.99, 4.16, 5.43]),
    strengths: Object.freeze([0.3, 0.9, 1.0, 0.7, 0.45]),
    damping: 0.18,
    excitation: 'ping',
    excitationSeconds: 0.0014,
    excitationMix: 0.32,
    excitationCutoff: 6200,
  }),
})

/** Two octaves of a diatonic ladder (15 rungs) for label phrases. */
export const WAYFIND_LADDER = Object.freeze([0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17, 19, 21, 23, 24])

/** Half-sweep of open/close pitch contour in semitones (total sweep is 3 semitones). */
const CONTOUR_HALF_SEMITONES = 1.5
const NOTE_SECONDS = 0.026
const NOTE_WEIGHT = 0.52
const CLOSE_DAMPING = 2.8
const ECHO_CEILING_SECONDS = 0.18

/** FNV-1a 32-bit hash for deterministic label mapping and excitation seeding. */
function fnv1a(text: string, seed = 0x811c9dc5): number {
  let h = seed >>> 0
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  h ^= h >>> 15
  h = Math.imul(h, 0x2c1b3c6d)
  h ^= h >>> 12
  return h >>> 0
}

/** Deterministic xorshift32 PRNG returning values in [-1, 1]. */
function makeNoise(seed: number): () => number {
  let state = (seed || 0x9e3779b9) >>> 0
  return () => {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    return ((state >>> 0) / 0x80000000) - 1
  }
}

/**
 * A label's phrase in semitones above the click's pitch: 1 to 3 notes derived
 * from the whole label so interior changes (cat vs cut) and shared ends
 * (thursday vs topography) produce distinct contours.
 */
export function wayfindLabelPhrase(label: string): number[] {
  const clean = label.toLowerCase().replace(/[^a-z0-9]/g, '')
  if (!clean) return []
  const rung = (n: number): number => WAYFIND_LADDER[n % WAYFIND_LADDER.length]
  const charIndex = (ch: string): number => {
    const code = ch.charCodeAt(0)
    return code >= 97 ? code - 97 : code - 48 + 26
  }
  if (clean.length === 1) return [rung(charIndex(clean[0]))]
  if (clean.length === 2) {
    return [rung(charIndex(clean[0])), rung(fnv1a(clean, 0x13579bdf))]
  }
  const first = rung(charIndex(clean[0]))
  const middle = rung(fnv1a(clean.slice(1, -1) + ':' + clean, 0x2468ace1))
  const last = rung(fnv1a(clean[clean.length - 1] + '#' + clean.length + ':' + clean, 0x55aa33cc))
  return [first, middle, last]
}

/** Medium low-pass cutoff (Hz) for a nesting depth: open air at 0, progressively muffled deeper. */
export function mediumCutoff(depth: number): number {
  if (depth <= 0) return 18000
  return Math.max(1250, 5200 / (1 + 0.55 * (depth - 1)))
}

/** Echo delay (seconds) for a multi-line span: 0 for single-line, monotonically increasing to ceiling. */
export function spanEchoLag(span: number): number {
  if (span <= 0) return 0
  return Math.min(ECHO_CEILING_SECONDS, 0.025 + 0.028 * Math.log2(1 + span))
}

export interface WayfindEvent {
  role: 'strike' | 'note' | 'echo'
  at: number
  seconds: number
  /** Starting pitch of the event, in hertz. */
  startHertz: number
  /** Ending pitch of the event, in hertz (equals startHertz for notes). */
  endHertz: number
  weight: number
  damping: number
  rough: number
  withExcitation: boolean
}

/** The sounding events of one wayfind click. Open rises and rings; close falls and stops. */
export function wayfindEvents(click: PairClick, settings: PairSoundSettings): WayfindEvent[] {
  const rough = click.paired ? 0 : settings.rough
  const lowRatio = 2 ** (-CONTOUR_HALF_SEMITONES / 12)
  const highRatio = 2 ** (CONTOUR_HALF_SEMITONES / 12)
  const isOpen = click.edge === 'open'
  const strikeSeconds = isOpen ? click.seconds * 1.15 : click.seconds
  const startHertz = click.pitch * (isOpen ? lowRatio : highRatio)
  const endHertz = click.pitch * (isOpen ? highRatio : lowRatio)

  const makeStrike = (at: number): WayfindEvent => ({
    role: 'strike',
    at,
    seconds: strikeSeconds,
    startHertz,
    endHertz,
    weight: 1,
    damping: isOpen ? 1 : CLOSE_DAMPING,
    rough,
    withExcitation: true,
  })

  const notes = wayfindLabelPhrase(settings.labels === 'off' ? '' : click.label ?? '').map((semitones) => click.pitch * 2 ** (semitones / 12))
  const events: WayfindEvent[] = []

  if (isOpen) {
    notes.forEach((hertz, i) => {
      events.push({
        role: 'note',
        at: i * NOTE_SECONDS,
        seconds: NOTE_SECONDS,
        startHertz: hertz,
        endHertz: hertz,
        weight: NOTE_WEIGHT,
        damping: 1.1,
        rough: 0,
        withExcitation: false,
      })
    })
    const strikeAt = notes.length * NOTE_SECONDS
    events.push(makeStrike(strikeAt))
    const echoStrength = settings.echo ?? 0
    const lag = spanEchoLag(click.span)
    if (echoStrength > 0 && lag > 0) {
      events.push({
        role: 'echo',
        at: strikeAt + lag,
        seconds: strikeSeconds * 0.85,
        startHertz: endHertz,
        endHertz: endHertz,
        weight: echoStrength * 0.45,
        damping: 1.4,
        rough: 0,
        withExcitation: false,
      })
    }
    return events
  }

  events.push(makeStrike(0))
  ;[...notes].reverse().forEach((hertz, i) => {
    events.push({
      role: 'note',
      at: strikeSeconds + i * NOTE_SECONDS,
      seconds: NOTE_SECONDS,
      startHertz: hertz,
      endHertz: hertz,
      weight: NOTE_WEIGHT,
      damping: CLOSE_DAMPING,
      rough: 0,
      withExcitation: false,
    })
  })
  return events
}

/** One-pole low-pass filter applied in place. */
function lowPassInPlace(samples: Float32Array, cutoffHz: number, sampleRate: number): void {
  if (cutoffHz >= sampleRate * 0.45) return
  const rc = 1 / (2 * Math.PI * cutoffHz)
  const dt = 1 / sampleRate
  const alpha = dt / (rc + dt)
  let y = 0
  for (let i = 0; i < samples.length; i++) {
    y += alpha * (samples[i] - y)
    samples[i] = y
  }
}

/** Render one event: modal partials with smooth pitch contour plus optional onset excitation. */
function renderEvent(event: WayfindEvent, texture: WayfindTexture, decay: number, sampleRate: number): Float32Array {
  const length = Math.max(1, Math.round(event.seconds * sampleRate))
  const out = new Float32Array(length)
  const nyquist = sampleRate / 2
  const rise = Math.max(1, Math.round(0.001 * sampleRate))
  const tail = Math.min(length, Math.round(0.004 * sampleRate))
  const glideEnd = Math.max(1, Math.round(length * 0.65))

  for (let k = 0; k < texture.ratios.length; k++) {
    const ratio = texture.ratios[k]
    const maxHz = Math.max(event.startHertz, event.endHertz) * ratio
    if (maxHz >= nyquist) continue
    const rate = (decay * event.damping * ratio ** texture.damping) / length
    const strength = texture.strengths[k]
    let phase = 0
    for (let i = 0; i < length; i++) {
      const frac = i < glideEnd ? i / glideEnd : 1
      const hz = (event.startHertz + (event.endHertz - event.startHertz) * frac) * ratio
      phase += (2 * Math.PI * hz) / sampleRate
      out[i] += strength * Math.exp(-rate * i) * Math.sin(phase)
    }
  }

  if (event.rough && Math.max(event.startHertz, event.endHertz) * event.rough < nyquist) {
    const rate = (decay * event.damping) / length
    let phase = 0
    for (let i = 0; i < length; i++) {
      const frac = i < glideEnd ? i / glideEnd : 1
      const hz = (event.startHertz + (event.endHertz - event.startHertz) * frac) * event.rough
      phase += (2 * Math.PI * hz) / sampleRate
      out[i] += 0.85 * Math.exp(-rate * i) * Math.sin(phase)
    }
  }

  if (event.withExcitation && texture.excitationMix > 0) {
    const excLen = Math.min(length, Math.max(4, Math.round(texture.excitationSeconds * sampleRate)))
    const exc = new Float32Array(excLen)
    const nextRand = makeNoise(fnv1a(`${texture.name}:${Math.round(event.startHertz)}`))
    for (let i = 0; i < excLen; i++) {
      const env = Math.exp((-5 * i) / excLen)
      exc[i] = nextRand() * env
    }
    lowPassInPlace(exc, texture.excitationCutoff, sampleRate)
    for (let i = 0; i < excLen; i++) out[i] += exc[i] * texture.excitationMix
  }

  for (let i = 0; i < rise; i++) out[i] *= i / rise
  for (let i = 0; i < tail; i++) out[length - 1 - i] *= i / tail
  for (let i = 0; i < length; i++) out[i] *= event.weight
  return out
}

/** Render one click in the wayfind voice: material, contour, medium filter, and RMS levelling. */
export function renderWayfindClick(click: PairClick, sampleRate: number, settings: PairSoundSettings): Float32Array {
  const events = wayfindEvents(click, settings)
  const texture = WAYFIND_TEXTURES[click.kind]
  const end = Math.max(...events.map((e) => e.at + e.seconds))
  const out = new Float32Array(Math.max(1, Math.round(end * sampleRate)))

  for (const event of events) {
    const samples = renderEvent(event, texture, settings.decay, sampleRate)
    const at = Math.round(event.at * sampleRate)
    for (let i = 0; i < samples.length && at + i < out.length; i++) out[at + i] += samples[i]
  }

  // Depth as medium: low-pass muffle deeper containers without pushing below the small-speaker band.
  lowPassInPlace(out, mediumCutoff(click.depth), sampleRate)

  const target = 10 ** ((settings.level ?? MODAL_LEVEL_DB) / 20)
  const now = rms(out)
  if (now > 0) {
    let scale = target / now
    let peak = 0
    for (const x of out) peak = Math.max(peak, Math.abs(x))
    if (peak * scale > 0.99) scale = 0.99 / peak
    for (let i = 0; i < out.length; i++) out[i] *= scale
  }
  return out
}
