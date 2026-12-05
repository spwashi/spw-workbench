/**
 * The polyphonic seam and cantus firmus (musical-sound.ts, the kernel;
 * navigation.spw ^"art_music"): a comma list sounds as a chord with a 12 ms
 * strum, a semicolon sequence steps in turn, a movement (~>) glides from part
 * to part, and a depth-0 pedal holds under the body so an outline
 * (maxDepth: 1) and the whole line share one harmonic spine.
 */

import { readLine, type LinePart, type SlotReading } from '../../line/read'
import { hashWordToIndex, levelToDb } from './musical-sound'

export interface SeamVoiceNote {
  role: 'cantus' | 'part' | 'glide' | 'cadence'
  label: string
  depth: number
  at: number
  seconds: number
  startHz: number
  endHz: number
  gain: number
}

export interface SeamRenderOptions {
  sampleRate?: number
  /** Maximum depth rendered (e.g. 1 for outline, Infinity for whole). */
  maxDepth?: number
  /** Include prolonged depth-0 cantus firmus pedal + closing cadence. Default true. */
  withCantus?: boolean
  /** Override total body window in seconds so outline and whole align sample-for-sample. */
  bodyDurationSec?: number
}

const DIATONIC_SEMITONES = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24]

function collectBodyNotes(
  reading: SlotReading,
  depth: number,
  startSec: number,
  windowSec: number,
  rootHz: number,
  maxDepth: number,
  notes: SeamVoiceNote[],
): void {
  if (depth > maxDepth) return
  const parts: LinePart[] = reading.parts
  if (!parts.length) return

  const octaveBoost = 2 ** Math.min(2, depth)
  const sep = reading.separator

  if (sep === ',') {
    // Comma list: simultaneous chordal triad/cluster with a 12 ms harp micro-strum
    parts.forEach((part, idx) => {
      const name = part.reading.word.text || part.text.trim()
      const deg = DIATONIC_SEMITONES[(idx * 2 + hashWordToIndex(name, 3)) % DIATONIC_SEMITONES.length]
      const hz = rootHz * octaveBoost * 2 ** (deg / 12)
      const at = startSec + idx * 0.012
      const dur = Math.max(0.08, windowSec - idx * 0.012)
      notes.push({ role: 'part', label: name, depth, at, seconds: dur, startHz: hz, endHz: hz, gain: 0.55 })
      if (part.reading.parts.length > 0 && depth + 1 <= maxDepth) {
        collectBodyNotes(part.reading, depth + 1, at + 0.03, dur * 0.75, rootHz, maxDepth, notes)
      }
    })
    return
  }

  if (sep === '~>') {
    // Movement: continuous pitch glide from part to part
    const slice = windowSec / parts.length
    const pitches = parts.map((part, idx) => {
      const name = part.reading.word.text || part.text.trim()
      const deg = DIATONIC_SEMITONES[(idx * 2 + hashWordToIndex(name, 2)) % DIATONIC_SEMITONES.length]
      return { name, hz: rootHz * octaveBoost * 2 ** (deg / 12), part }
    })
    pitches.forEach((item, idx) => {
      const nextHz = pitches[Math.min(pitches.length - 1, idx + 1)].hz
      notes.push({
        role: 'glide',
        label: item.name,
        depth,
        at: startSec + idx * slice,
        seconds: slice,
        startHz: item.hz,
        endHz: nextHz,
        gain: 0.6,
      })
    })
    return
  }

  // Semicolon sequence (or single nested child): stepped in turn across windowSec
  const slice = windowSec / parts.length
  parts.forEach((part, idx) => {
    const name = part.reading.word.text || part.text.trim()
    const deg = DIATONIC_SEMITONES[(idx + hashWordToIndex(name, 4)) % DIATONIC_SEMITONES.length]
    const hz = rootHz * octaveBoost * 2 ** (deg / 12)
    const at = startSec + idx * slice
    const hasInner = part.reading.parts.length > 0
    notes.push({
      role: 'part',
      label: name,
      depth,
      at,
      seconds: hasInner ? Math.min(0.14, slice * 0.45) : slice * 0.9,
      startHz: hz,
      endHz: hz,
      gain: 0.6,
    })
    if (hasInner && depth + 1 <= maxDepth) {
      collectBodyNotes(part.reading, depth + 1, at + slice * 0.28, slice * 0.68, rootHz, maxDepth, notes)
    }
  })
}

/** Estimate natural body duration in seconds from the full line tree so outline & whole share timing. */
function naturalBodyWindow(reading: SlotReading): number {
  let maxDepth = 1
  let totalLeaves = 0
  const walk = (r: SlotReading, d: number): void => {
    maxDepth = Math.max(maxDepth, d)
    if (!r.parts.length) {
      totalLeaves++
      return
    }
    for (const p of r.parts) walk(p.reading, d + 1)
  }
  walk(reading, 1)
  if (reading.separator === ',' && maxDepth <= 2) return 0.52
  return Math.min(2.2, Math.max(0.55, totalLeaves * 0.22 + (maxDepth - 1) * 0.24))
}

/** Build the polyphonic note schedule for a Spw line (seam + cantus firmus). */
export function seamAndCantusNotes(source: string, options: SeamRenderOptions = {}): { rootHz: number; totalSec: number; notes: SeamVoiceNote[] } {
  const reading = readLine(source)
  const maxDepth = options.maxDepth ?? Infinity
  const withCantus = options.withCantus ?? true
  const roots = [196.0, 220.0, 246.94, 261.63]
  const headWord = reading.word.text || 'spw'
  const rootHz = roots[hashWordToIndex(headWord, roots.length)]
  const bodyWindow = options.bodyDurationSec ?? naturalBodyWindow(reading)
  const leadIn = 0.08
  const cadenceDur = 0.16
  const totalSec = leadIn + bodyWindow + cadenceDur

  const notes: SeamVoiceNote[] = []
  if (withCantus) {
    // Prolonged tonic + fifth pedal spanning the entire container
    notes.push({
      role: 'cantus',
      label: headWord,
      depth: 0,
      at: 0,
      seconds: leadIn + bodyWindow,
      startHz: rootHz,
      endHz: rootHz,
      gain: 0.42,
    })
    notes.push({
      role: 'cantus',
      label: `${headWord}:5th`,
      depth: 0,
      at: 0,
      seconds: leadIn + bodyWindow,
      startHz: rootHz * 1.5,
      endHz: rootHz * 1.5,
      gain: 0.22,
    })
    // Closing tonic cadence
    notes.push({
      role: 'cadence',
      label: `end:${headWord}`,
      depth: 0,
      at: leadIn + bodyWindow,
      seconds: cadenceDur,
      startHz: rootHz * 2,
      endHz: rootHz,
      gain: 0.38,
    })
  }

  collectBodyNotes(reading, 1, leadIn, bodyWindow, rootHz, maxDepth, notes)
  return { rootHz, totalSec, notes }
}

/** Render a Spw line with polyphonic seam timing (',' chord vs ';' sequence vs '~>' glide) and cantus firmus. */
export function renderSeamAndCantus(source: string, options: SeamRenderOptions = {}): Float32Array {
  const sampleRate = options.sampleRate ?? 44100
  const plan = seamAndCantusNotes(source, options)
  const out = new Float32Array(Math.max(1, Math.round(plan.totalSec * sampleRate)))
  const nyquist = sampleRate / 2

  for (const n of plan.notes) {
    const startAt = Math.round(n.at * sampleRate)
    const len = Math.max(1, Math.round(n.seconds * sampleRate))
    const rise = Math.max(1, Math.round((n.role === 'cantus' ? 0.018 : 0.003) * sampleRate))
    const fall = Math.min(len, Math.round(0.012 * sampleRate))
    const harmonics = n.role === 'cantus' ? [1, 2, 3] : [1, 2, 3, 4]
    const weights = n.role === 'cantus' ? [1, 0.45, 0.2] : [0.7, 1.0, 0.5, 0.25]

    for (let k = 0; k < harmonics.length; k++) {
      const mult = harmonics[k]
      if (Math.max(n.startHz, n.endHz) * mult >= nyquist) continue
      let phase = 0
      const decay = n.role === 'cantus' ? 0.8 / len : (n.role === 'glide' ? 1.4 / len : 3.4 / len)
      for (let i = 0; i < len && startAt + i < out.length; i++) {
        const frac = i / len
        const hz = (n.startHz + (n.endHz - n.startHz) * frac) * mult
        phase += (2 * Math.PI * hz) / sampleRate
        let env = Math.exp(-decay * i)
        if (i < rise) env *= i / rise
        if (i > len - fall) env *= (len - i) / fall
        out[startAt + i] += n.gain * weights[k] * env * Math.sin(phase)
      }
    }
  }

  return levelToDb(out, -20)
}
