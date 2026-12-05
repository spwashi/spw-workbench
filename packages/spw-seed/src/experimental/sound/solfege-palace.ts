/**
 * Spw solfege and the acoustic cloze memory palace (musical-sound.ts, the
 * kernel).
 *
 *   spwSolfege         (operator × container wall × edge) as one-syllable
 *                      vocables, Konnakol and Canntaireachd style: the act
 *                      gives the consonant, the wall the vowel, a close ends
 *                      on t; renderSolfegeAudio voices them through F1 and F2.
 *   clozePalace        #:domain › #>anchor › ^frame › keys as a walk: a
 *                      landmark phrase for the anchor, a room drone, a peg per
 *                      key; a masked peg is a rest with a faint tick.
 */

import { MODAL_SCALES, SCALE_CHOICES, hashWordToIndex, levelToDb, type ModalScaleName } from './musical-sound'
import { wayfindLabelPhrase } from './wayfind-sound'

const OP_CONSONANT: Readonly<Record<string, { onset: string; kind: 'plosive' | 'fricative' | 'nasal' | 'glide' }>> = Object.freeze({
  '!': { onset: 't', kind: 'plosive' },
  '*': { onset: 'k', kind: 'plosive' },
  '=': { onset: 'p', kind: 'plosive' },
  '~': { onset: 'sh', kind: 'fricative' },
  '?': { onset: 'h', kind: 'fricative' },
  '&': { onset: 'm', kind: 'nasal' },
  '<>': { onset: 'n', kind: 'nasal' },
  '.': { onset: 'd', kind: 'plosive' },
  '@': { onset: 'y', kind: 'glide' },
  '^': { onset: 'r', kind: 'glide' },
  '$': { onset: 'v', kind: 'fricative' },
  '%': { onset: 'z', kind: 'fricative' },
  '#': { onset: 'l', kind: 'glide' },
})

const WALL_VOWEL: Readonly<Record<string, { nucleus: string; f1: number; f2: number }>> = Object.freeze({
  '{': { nucleus: 'ah', f1: 730, f2: 1090 },
  '(': { nucleus: 'oh', f1: 500, f2: 870 },
  '[': { nucleus: 'ee', f1: 290, f2: 2250 },
  '<': { nucleus: 'ai', f1: 620, f2: 1650 },
  '': { nucleus: 'uh', f1: 520, f2: 1400 },
})

export interface SolfegeSyllable {
  syllable: string
  operator: string
  wall: '{' | '(' | '[' | '<' | ''
  edge: 'open' | 'close' | 'atom'
  f1: number
  f2: number
  pitchHz: number
  durationSec: number
}

/** Convert a Spw expression into subvocalizable 1-syllable Konnakol/Canntaireachd vocables. */
export function spwSolfege(source: string): SolfegeSyllable[] {
  const out: SolfegeSyllable[] = []
  const stack: Array<'{' | '(' | '[' | '<'> = []
  let pendingOp = ''
  let i = 0

  const closeMap: Record<string, '{' | '(' | '[' | '<'> = { '}': '{', ')': '(', ']': '[', '>': '<' }

  while (i < source.length) {
    const two = source.slice(i, i + 2)
    const ch = source[i]
    if (/\s/.test(ch)) {
      i++
      continue
    }
    if (two === '<>') {
      pendingOp = '<>'
      i += 2
      continue
    }
    if (two === '~>' || two === '=>') {
      out.push({ syllable: 'wah', operator: '~>', wall: '', edge: 'atom', f1: 450, f2: 1150, pitchHz: 293.66, durationSec: 0.11 })
      i += 2
      continue
    }
    if (ch in OP_CONSONANT) {
      pendingOp = ch
      i++
      continue
    }
    if (ch === '{' || ch === '(' || ch === '[' || ch === '<') {
      const c = OP_CONSONANT[pendingOp]?.onset ?? 'b'
      const v = WALL_VOWEL[ch]
      const depth = stack.length
      stack.push(ch)
      out.push({
        syllable: `${c}${v.nucleus}`,
        operator: pendingOp,
        wall: ch,
        edge: 'open',
        f1: v.f1,
        f2: v.f2,
        pitchHz: 261.63 * 2 ** ((depth * 2) / 12),
        durationSec: 0.12,
      })
      pendingOp = ''
      i++
      continue
    }
    if (ch in closeMap) {
      const wall = closeMap[ch]
      if (stack.length && stack[stack.length - 1] === wall) stack.pop()
      const depth = stack.length
      const v = WALL_VOWEL[wall]
      out.push({
        syllable: `${v.nucleus}t`,
        operator: '',
        wall,
        edge: 'close',
        f1: v.f1,
        f2: v.f2,
        pitchHz: 246.94 * 2 ** ((depth * 2) / 12),
        durationSec: 0.085,
      })
      pendingOp = ''
      i++
      continue
    }
    if (ch === ',' || ch === ';') {
      out.push({
        syllable: ch === ',' ? 'mm' : 'ka',
        operator: ch,
        wall: '',
        edge: 'atom',
        f1: ch === ',' ? 320 : 650,
        f2: ch === ',' ? 1050 : 1350,
        pitchHz: 261.63,
        durationSec: ch === ',' ? 0.065 : 0.08,
      })
      i++
      continue
    }
    // Identifier / word span
    let end = i
    while (end < source.length && /[A-Za-z0-9_."':-]/.test(source[end])) end++
    if (end > i) {
      if (pendingOp) {
        const c = OP_CONSONANT[pendingOp]?.onset ?? 'd'
        const v = WALL_VOWEL['']
        out.push({
          syllable: `${c}${v.nucleus}`,
          operator: pendingOp,
          wall: '',
          edge: 'atom',
          f1: v.f1,
          f2: v.f2,
          pitchHz: 293.66,
          durationSec: 0.1,
        })
        pendingOp = ''
      }
      i = end
      continue
    }
    i++
  }

  return out
}

/** Biquad bandpass filter for vocal-tract formant synthesis. */
function bandpassFormant(input: Float32Array, centerHz: number, q: number, sampleRate: number): Float32Array {
  const out = new Float32Array(input.length)
  const w0 = (2 * Math.PI * Math.min(centerHz, sampleRate * 0.42)) / sampleRate
  const alpha = Math.sin(w0) / (2 * q)
  const b0 = alpha
  const b1 = 0
  const b2 = -alpha
  const a0 = 1 + alpha
  const a1 = -2 * Math.cos(w0)
  const a2 = 1 - alpha

  let x1 = 0, x2 = 0, y1 = 0, y2 = 0
  for (let i = 0; i < input.length; i++) {
    const x0 = input[i]
    const y0 = (b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0
    out[i] = y0
    x2 = x1; x1 = x0
    y2 = y1; y1 = y0
  }
  return out
}

/** Synthesize formant-shaped vocal syllables for a SolfegeSyllable sequence. */
export function renderSolfegeAudio(syllables: readonly SolfegeSyllable[], sampleRate = 44100): Float32Array {
  const gapLen = Math.round(0.028 * sampleRate)
  const totalSamples = syllables.reduce((sum, s) => sum + Math.round(s.durationSec * sampleRate) + gapLen, 0)
  const out = new Float32Array(Math.max(1, totalSamples))

  let cursor = 0
  for (const syl of syllables) {
    const len = Math.max(1, Math.round(syl.durationSec * sampleRate))
    const raw = new Float32Array(len)
    const startPitch = syl.edge === 'open' ? syl.pitchHz * 0.94 : (syl.edge === 'close' ? syl.pitchHz * 1.06 : syl.pitchHz)
    const endPitch = syl.edge === 'open' ? syl.pitchHz * 1.08 : (syl.edge === 'close' ? syl.pitchHz * 0.92 : syl.pitchHz)

    // Glottal-like harmonic source (1/h rolloff)
    let phase = 0
    for (let i = 0; i < len; i++) {
      const f0 = startPitch + (endPitch - startPitch) * (i / len)
      phase += f0 / sampleRate
      if (phase >= 1) phase -= 1
      // Band-limited saw/glottal approximation over first 10 harmonics
      let glottal = 0
      for (let h = 1; h <= 10; h++) {
        if (f0 * h >= sampleRate / 2) break
        glottal += Math.sin(2 * Math.PI * h * phase) / (h ** 0.85)
      }
      raw[i] = glottal * 0.25
    }

    // Two-formant vocal tract shaping (F1 + F2)
    const f1Wave = bandpassFormant(raw, syl.f1, 5.5, sampleRate)
    const f2Wave = bandpassFormant(raw, syl.f2, 7.0, sampleRate)

    const onsetLen = Math.min(len, Math.round(0.014 * sampleRate))
    const tailLen = Math.min(len, Math.round((syl.edge === 'close' ? 0.008 : 0.018) * sampleRate))

    for (let i = 0; i < len && cursor + i < out.length; i++) {
      let sample = f1Wave[i] * 1.0 + f2Wave[i] * 0.65
      // Crisp onset burst for consonant
      if (i < onsetLen && syl.operator) {
        const detNoise = Math.sin(i * 12.9898 + syl.f2) * 43758.5453
        const fracNoise = (detNoise - Math.floor(detNoise)) * 2 - 1
        sample += fracNoise * 0.22 * (1 - i / onsetLen)
      }
      if (i < onsetLen) sample *= i / onsetLen
      if (i > len - tailLen) sample *= (len - i) / tailLen
      out[cursor + i] = sample
    }
    cursor += len + gapLen
  }

  return levelToDb(out, -19)
}

export interface PalacePeg {
  index: number
  key: string
  gloss: string
  degreeSemitones: number
  pitchHz: number
  atSec: number
  durationSec: number
  cloze: boolean
}

export interface ClozePalace {
  anchor: string
  domain: string
  scaleName: ModalScaleName
  room: string
  rootHz: number
  totalSec: number
  landmarkRungs: number[]
  pegs: PalacePeg[]
}

/**
 * Build a 4-tier Acoustic Memory Palace from a Spw surface (#:domain -> #>anchor -> ^frame -> keys),
 * masking any peg indices in `clozeIndices` into rhythmic rests for active recall.
 */
export function clozePalace(
  source: string,
  options: { clozeIndices?: readonly number[]; rootHz?: number; pegSeconds?: number } = {},
): ClozePalace {
  const domainMatch = source.match(/#:domain\s+#!([A-Za-z0-9_.-]+)/)
  const anchorMatch = source.match(/#>([A-Za-z0-9_.-]+)/)
  const frameMatches = [...source.matchAll(/\^\[?"?([A-Za-z0-9_.-]+)"?\]?\s*\{/g)]

  const domain = domainMatch?.[1] ?? 'general'
  const anchor = anchorMatch?.[1] ?? 'palace'
  const room = frameMatches.length ? frameMatches[frameMatches.length - 1][1] : 'room'

  const scaleName = SCALE_CHOICES[hashWordToIndex(domain, SCALE_CHOICES.length)]
  const scale = MODAL_SCALES[scaleName]
  const rootHz = options.rootHz ?? 261.63
  const pegSec = options.pegSeconds ?? 0.34
  const clozeSet = new Set(options.clozeIndices ?? [])

  // Extract key: "value" or key = value bindings from the innermost/target block
  const rawPairs = [...source.matchAll(/([A-Za-z_][A-Za-z0-9_]*)\s*[:=]\s*"([^"]+)"/g)]
  const entries = rawPairs.length
    ? rawPairs.map((m) => ({ key: m[1], gloss: m[2] }))
    : [{ key: 'item_1', gloss: source.trim() }]

  const landmarkRungs = wayfindLabelPhrase(anchor)
  const landmarkDur = landmarkRungs.length * 0.08 + 0.16
  const gapSec = 0.08

  const pegs: PalacePeg[] = entries.map((entry, idx) => {
    const semi = scale[idx % scale.length] + 12 * Math.floor(idx / scale.length)
    return {
      index: idx,
      key: entry.key,
      gloss: entry.gloss,
      degreeSemitones: semi,
      pitchHz: rootHz * 2 ** (semi / 12),
      atSec: landmarkDur + idx * (pegSec + gapSec),
      durationSec: pegSec,
      cloze: entry.gloss === '_' || clozeSet.has(idx),
    }
  })

  const totalSec = landmarkDur + entries.length * (pegSec + gapSec) + 0.2
  return { anchor, domain, scaleName, room, rootHz, totalSec, landmarkRungs, pegs }
}

/** Render a ClozePalace walk to mono PCM audio: landmark bell + modal room pedal + pentatonic pegs (or cloze rests). */
export function renderClozePalaceAudio(palace: ClozePalace, sampleRate = 44100): Float32Array {
  const out = new Float32Array(Math.max(1, Math.round(palace.totalSec * sampleRate)))
  const nyquist = sampleRate / 2

  // 1. Continuous soft room drone (root + fifth) across the walk
  const droneRoot = palace.rootHz * 0.5
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate
    const fadeIn = Math.min(1, i / (0.04 * sampleRate))
    const fadeOut = Math.min(1, (out.length - i) / (0.08 * sampleRate))
    out[i] += 0.035 * fadeIn * fadeOut * (Math.sin(2 * Math.PI * droneRoot * t) + 0.5 * Math.sin(2 * Math.PI * droneRoot * 1.5 * t))
  }

  // 2. Landmark chime at entry
  palace.landmarkRungs.forEach((semi, idx) => {
    const startAt = Math.round(idx * 0.075 * sampleRate)
    const len = Math.round(0.14 * sampleRate)
    const hz = palace.rootHz * 2 * 2 ** (semi / 12)
    if (hz < nyquist) {
      for (let i = 0; i < len && startAt + i < out.length; i++) {
        out[startAt + i] += 0.28 * Math.exp((-5 * i) / len) * Math.sin((2 * Math.PI * hz * i) / sampleRate)
      }
    }
  })

  // 3. Loci / Pegs (masked pegs become a rhythmic rest with a faint cue tick on beat 1)
  for (const peg of palace.pegs) {
    const startAt = Math.round(peg.atSec * sampleRate)
    const len = Math.round(peg.durationSec * sampleRate)
    if (peg.cloze) {
      const tickLen = Math.min(len, Math.round(0.012 * sampleRate))
      for (let i = 0; i < tickLen && startAt + i < out.length; i++) {
        out[startAt + i] += 0.08 * Math.exp((-8 * i) / tickLen) * Math.sin((2 * Math.PI * 880 * i) / sampleRate)
      }
      continue
    }
    const rise = Math.max(1, Math.round(0.008 * sampleRate))
    const fall = Math.min(len, Math.round(0.02 * sampleRate))
    for (let h = 1; h <= 4; h++) {
      const freq = peg.pitchHz * h
      if (freq >= nyquist) break
      const w = (2 * Math.PI * freq) / sampleRate
      const weight = [0.75, 1.0, 0.45, 0.2][h - 1]
      for (let i = 0; i < len && startAt + i < out.length; i++) {
        let env = Math.exp((-2.8 * i) / len)
        if (i < rise) env *= i / rise
        if (i > len - fall) env *= (len - i) / fall
        out[startAt + i] += 0.36 * weight * env * Math.sin(w * i)
      }
    }
  }

  // Fixed gain calibration (never boost rests when pegs are masked!)
  let peak = 0
  for (const x of out) peak = Math.max(peak, Math.abs(x))
  const scale = peak > 0.95 ? 0.95 / peak : 0.42
  for (let i = 0; i < out.length; i++) out[i] *= scale
  return out
}
