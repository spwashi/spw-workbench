/**
 * spw hear — a click for every brace of a text, written to a WAV file
 * (seed's pairSound, tuned by an ear line).
 *
 * Supports:
 *   - Default click stream: start phrase (unless --no-phrases), one click per
 *     brace in order, stop phrase.
 *   - --ear '<line>': tune with ^ear{ =voice[wayfind] %level[-24] %echo[0.4] … }
 *   - --compare '<line>': render one source under two ear lines to two WAV files
 *     and print side-by-side acoustic measures.
 *   - --walk: walk a caret across every brace boundary (pairMoves + addressAt).
 *   - --speak [--rate <wpm>]: interleave fast spoken/spearcon names (via macOS
 *     `say`) with clicks so closes are matched by name, not by memory.
 */

import { execFileSync } from 'node:child_process'
import { promises as fs, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  PAIR_SOUND,
  caretWalkCues,
  classifyCitation,
  describeContainerRelation,
  pairSound,
  parse,
  readEarcons,
  regionResonance,
  renderClick,
  renderPairSound,
  resonanceClicks,
  resolveFragment,
  saidWithClicks,
  scanPairLabels,
  soundMeasures,
  spokenLine,
  wavBytes,
  type PairClick,
  type PairSoundSettings,
} from '@spwashi/spw-seed'
import { printHelpPage } from './help'
import { readLineInput, splitArgs } from './line-input'

const SAMPLE_RATE = 44100
const SHOWN = 40
const DEFAULT_SPEECH_RATE = 250

export function printHearHelp(): void {
  printHelpPage({
    title: 'Spw Hear — a click for every brace, written to a WAV file',
    usage: [
      "spw hear --line '<spw>' --out clicks.wav [--ear '^ear{ =voice[wayfind] }']",
      "spw hear --line '<spw>' --out a.wav --ear '^ear{ =voice[modal] }' --compare '^ear{ =voice[wayfind] }'",
      "spw hear --line '<spw>' --out walk.wav --ear '^ear{ =voice[wayfind] }' --walk --speak",
      'spw hear <region.spw> --against <reference.spw> --out relation.wav',
      'spw hear <file.spw> --out clicks.wav [--gap 0.09] [--no-phrases]',
    ],
    sections: [
      {
        title: 'Flags',
        lines: [
          '--out <path> / -o <path>  The WAV file to write (16-bit mono, 44.1 kHz); required',
          '--out-b <path>            Second WAV path when using --compare (default: <out>.b.wav)',
          "--line '<spw>'            Hear one line given on the command line",
          '--stdin                   Hear standard input',
          "--ear '<line>'            Tune the sound: =voice[click|modal|wayfind] %level[-24] %echo[0.4] %low[300] %high[3000]",
          "--compare '<line>'        Render a second ear line and print side-by-side acoustic measures",
          '--against <file.spw>      Compare named containers with a reference region; either file may end in #anchor',
          '--walk                    Walk a caret across every brace boundary (crossing cues + addresses)',
          '--speak                   Interleave spoken names (macOS say); =labels[melody] keeps both voice and melody',
          '--rate <wpm>              Speech rate for --speak in words per minute (default 250)',
          '--gap <seconds>           Silence between clicks (default 0.09)',
          '--no-phrases              Omit the 3-note start and stop bookend phrases',
        ],
      },
      {
        title: 'Notes',
        lines: [
          'Prints structural cues and the spoken form for --line. A region comparison sounds up to 12 relations.',
          'A word the ear line does not know is reported and left out; an empty ear line is the default sound.',
          'Experimental (spw.pair-sound/1, spw.earcons/1).',
        ],
      },
    ],
  })
}

function concatSamples(chunks: Float32Array[]): Float32Array {
  const total = chunks.reduce((sum, c) => sum + c.length, 0)
  const out = new Float32Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

/** Parse 16-bit little-endian PCM mono samples from a WAV buffer. */
function decodePcm16Wav(buf: Buffer): Float32Array {
  let pos = 12
  while (pos + 8 <= buf.length) {
    const id = buf.subarray(pos, pos + 4).toString('ascii')
    const size = buf.readUInt32LE(pos + 4)
    if (id === 'data') {
      const start = pos + 8
      const count = Math.floor(Math.min(size, buf.length - start) / 2)
      const samples = new Float32Array(count)
      for (let i = 0; i < count; i++) samples[i] = buf.readInt16LE(start + i * 2) / 32768
      return samples
    }
    pos += 8 + size + (size % 2)
  }
  return new Float32Array(0)
}

/** Trim leading and trailing near-silence and normalize RMS so speech sits beside clicks. */
function trimAndLevelSpeech(samples: Float32Array, targetDb = -19): Float32Array {
  const threshold = 0.008
  let start = 0
  while (start < samples.length && Math.abs(samples[start]) < threshold) start++
  let end = samples.length
  while (end > start && Math.abs(samples[end - 1]) < threshold) end--
  const pad = Math.round(0.012 * SAMPLE_RATE)
  const slice = samples.slice(Math.max(0, start - pad), Math.min(samples.length, end + pad))
  const now = soundMeasures.rms(slice)
  if (now <= 0) return slice
  const target = 10 ** (targetDb / 20)
  let scale = target / now
  let peak = 0
  for (const x of slice) peak = Math.max(peak, Math.abs(x))
  if (peak * scale > 0.95) scale = 0.95 / peak
  for (let i = 0; i < slice.length; i++) slice[i] *= scale
  return slice
}

/** Synthesize a short spoken phrase/spearcon using macOS `say` at 44.1 kHz mono. */
function synthesizeSpeech(text: string, rate: number): Float32Array {
  const clean = text.trim()
  if (!clean) return new Float32Array(0)
  const dir = mkdtempSync(path.join(tmpdir(), 'spw-say-'))
  const wavPath = path.join(dir, 'clip.wav')
  try {
    try {
      execFileSync('say', ['-r', String(rate), '-o', wavPath, '--data-format=LEI16@44100', clean], { stdio: 'ignore' })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('spw hear: --speak needs the macOS say command, which is not on this machine')
      throw error
    }
    const raw = readFileSync(wavPath)
    return trimAndLevelSpeech(decodePcm16Wav(raw))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

interface AcousticSummary {
  voice: string
  clicks: number
  durationSec: number
  minInBand: number
  rmsSpreadDb: number
  openOnset10ms: number
  closeOnset10ms: number
  openSlopeHz: number
  closeSlopeHz: number
}

function measureClicks(clicks: readonly PairClick[], settings: PairSoundSettings, totalSamples: number): AcousticSummary {
  const low = settings.low ?? 300
  const high = settings.high ?? 3000
  let minInBand = 1
  const levels: number[] = []
  const openOnsets: number[] = []
  const closeOnsets: number[] = []
  const openSlopes: number[] = []
  const closeSlopes: number[] = []

  for (const click of clicks) {
    const s = renderClick(click, SAMPLE_RATE, settings)
    const share = soundMeasures.bandShare(s, low, high, SAMPLE_RATE)
    minInBand = Math.min(minInBand, share)
    const r = soundMeasures.rms(s)
    if (r > 0) levels.push(20 * Math.log10(r))
    const onset = soundMeasures.onsetShare(s, 0.01, SAMPLE_RATE)
    const slope = soundMeasures.contourSlope(s, SAMPLE_RATE)
    if (click.edge === 'open') {
      openOnsets.push(onset)
      openSlopes.push(slope)
    } else {
      closeOnsets.push(onset)
      closeSlopes.push(slope)
    }
  }
  const avg = (xs: number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)
  const spread = levels.length ? Math.max(...levels) - Math.min(...levels) : 0
  return {
    voice: settings.voice ?? 'click',
    clicks: clicks.length,
    durationSec: totalSamples / SAMPLE_RATE,
    minInBand: clicks.length ? minInBand : 0,
    rmsSpreadDb: spread,
    openOnset10ms: avg(openOnsets),
    closeOnset10ms: avg(closeOnsets),
    openSlopeHz: avg(openSlopes),
    closeSlopeHz: avg(closeSlopes),
  }
}

function parseEar(ear: string | undefined, options: { relative: boolean; speak: boolean }): PairSoundSettings {
  const base: PairSoundSettings = options.relative ? { ...PAIR_SOUND, voice: 'wayfind' } : PAIR_SOUND
  const speechBase: PairSoundSettings = options.speak ? { ...base, labels: 'off' } : base
  if (ear === undefined) return speechBase
  const reading = readEarcons(ear, speechBase)
  for (const problem of reading.problems) {
    console.error(`spw hear: ear ${problem.word}: ${problem.problem}${problem.written ? ` (${problem.written})` : ''}`)
  }
  return reading.settings
}

type Speak = (text: string) => Float32Array
interface HearTake {
  samples: Float32Array
  lines: string[]
  clicks: PairClick[]
  description: string
}

function renderWalkAudio(text: string, settings: PairSoundSettings, gapSeconds: number, speak?: Speak): HearTake {
  const steps = caretWalkCues(text, settings)
  const gap = new Float32Array(Math.round(gapSeconds * SAMPLE_RATE))
  const microGap = new Float32Array(Math.round(0.035 * SAMPLE_RATE))
  const pieces: Float32Array[] = []
  const lines: string[] = []
  const clicks: PairClick[] = []

  steps.forEach((step, idx) => {
    if (idx > 0) pieces.push(gap, gap)
    const descParts: string[] = []
    if (step.collapsed) {
      descParts.push(`jump → ${step.address.text || 'top'}`)
      if (speak) pieces.push(speak(step.address.text.replace(/›/g, ', ') || 'top'))
    } else {
      step.move.left.forEach(({ click }, i) => {
        const name = step.leftNames[i] ?? ''
        clicks.push(click)
        pieces.push(renderClick(click, SAMPLE_RATE, settings))
        if (speak && name) pieces.push(microGap, speak(`end ${name}`))
        pieces.push(microGap)
        descParts.push(`out ${click.kind}${name ? `(${name})` : ''}`)
      })
      step.move.entered.forEach(({ click }, i) => {
        const name = step.enteredNames[i] ?? ''
        clicks.push(click)
        pieces.push(renderClick(click, SAMPLE_RATE, settings))
        if (speak && name) pieces.push(microGap, speak(name))
        pieces.push(microGap)
        descParts.push(`in ${click.kind}${name ? `(${name})` : ''}`)
      })
    }
    lines.push(`  step ${idx + 1} [${step.from}→${step.to}] ${descParts.join(', ')}  @ ${step.address.text || 'top'}`)
  })

  return { samples: concatSamples(pieces), lines, clicks, description: `${steps.length} caret steps` }
}

function renderSpokenInterleavedAudio(text: string, settings: PairSoundSettings, gapSeconds: number, speak: Speak): HearTake {
  const timeline = saidWithClicks(text, { settings })
  const gap = new Float32Array(Math.round(gapSeconds * SAMPLE_RATE))
  const microGap = new Float32Array(Math.round(0.035 * SAMPLE_RATE))
  const pieces: Float32Array[] = []
  const lines: string[] = []

  for (let i = 0; i < timeline.items.length; i++) {
    const item = timeline.items[i]
    if (i > 0) pieces.push(microGap)
    if (item.kind === 'click') {
      pieces.push(renderClick(item.click, SAMPLE_RATE, settings))
      // If a close click is not adjacent to a spoken 'end' clause, say its pair name aloud.
      const prev = timeline.items[i - 1]
      const next = timeline.items[i + 1]
      const hasEndClause =
        (prev?.kind === 'clause' && prev.clause.role === 'end') ||
        (next?.kind === 'clause' && next.clause.role === 'end')
      if (item.click.edge === 'close' && item.pairName && !hasEndClause) {
        pieces.push(microGap, speak(`end ${item.pairName}`))
        lines.push(`  click ${item.click.edge.padEnd(5)} ${item.click.kind} d${item.click.depth} ${Math.round(item.click.pitch)} Hz  → say "end ${item.pairName}"`)
      } else {
        lines.push(`  click ${item.click.edge.padEnd(5)} ${item.click.kind} d${item.click.depth} ${Math.round(item.click.pitch)} Hz${item.pairName ? `  (${item.pairName})` : ''}`)
      }
    } else {
      pieces.push(speak(item.clause.says), gap)
      lines.push(`  say   ${item.clause.role.padEnd(5)} "${item.clause.says}"`)
    }
  }
  return { samples: concatSamples(pieces), lines, clicks: timeline.clicks, description: `${lines.length} interleaved events` }
}

function renderBraceAudio(text: string, settings: PairSoundSettings, gap: number, phrases: boolean): HearTake {
  const scan = scanPairLabels(text)
  const sound = pairSound(scan, settings)
  const samples = renderPairSound(sound, { gap, phrases, settings, sampleRate: SAMPLE_RATE })
  const lines: string[] = []
  if (phrases && sound.start.length) lines.push(`  start phrase (${sound.start.length} notes: ${sound.start.map((n) => Math.round(n)).join(', ')} Hz)`)
  for (const click of sound.clicks) {
    const timbre = click.timbre.some((s) => s > 0) ? `  overtones ${click.timbre.join(' ')}` : ''
    lines.push(`  line ${click.line} ${click.edge.padEnd(5)} ${click.kind} d${click.depth} ${Math.round(click.pitch)} Hz${click.label ? `  _${click.label}` : ''}${timbre}${click.paired ? '' : '  (no partner)'}`)
  }
  if (phrases && sound.stop.length) lines.push(`  stop  phrase (${sound.stop.length} notes: ${sound.stop.map((n) => Math.round(n)).join(', ')} Hz)`)
  const unpaired = scan.unreleased.length + scan.stray.length
  return { samples, lines, clicks: sound.clicks, description: `${sound.clicks.length} clicks, ${scan.pairs.length} pairs, ${unpaired} without a partner` }
}

function renderRelativeAudio(reference: string, text: string, settings: PairSoundSettings, gapSeconds: number, speak?: Speak): HearTake {
  const reading = regionResonance(reference, text, settings)
  if (!reading.relations) {
    const { reference: a, candidate: b } = reading
    throw new Error(`spw hear: --against needs two complete brace trees (reference: ${a.unpaired} unpaired, ${a.crossings} crossings; candidate: ${b.unpaired} unpaired, ${b.crossings} crossings)`)
  }
  const gap = new Float32Array(Math.round(gapSeconds * SAMPLE_RATE))
  const microGap = new Float32Array(Math.round(0.035 * SAMPLE_RATE))
  const pieces: Float32Array[] = []
  const clicks: PairClick[] = []
  const lines: string[] = []
  const changes = reading.relations.filter((relation) => relation.kind !== 'shared' && relation.kind !== 'ambiguous')
  const landmarks = reading.relations.filter((relation) => relation.kind === 'shared')
  const selected = [...changes, ...landmarks.slice(0, 3)].slice(0, 12)
  for (const [i, relation] of selected.entries()) {
    if (i) pieces.push(gap)
    const cue = resonanceClicks(relation)
    for (const [j, click] of cue.entries()) {
      if (j) pieces.push(microGap)
      pieces.push(renderClick(click, SAMPLE_RATE, settings))
      clicks.push(click)
    }
    const summary = describeContainerRelation(relation)
    if (speak) pieces.push(microGap, speak(summary.replace(/›/g, ', ')))
    lines.push(`  cue ${i + 1}  ${summary}`)
  }
  const sounded = new Set(selected)
  for (const relation of reading.relations) {
    if (!sounded.has(relation)) lines.push(`  text   ${describeContainerRelation(relation)}`)
  }
  lines.push(`  unnamed containers: ${reading.reference.anonymous} reference, ${reading.candidate.anonymous} candidate`)
  return {
    samples: concatSamples(pieces),
    lines,
    clicks,
    description: `${selected.length} of ${reading.relations.length} named relations sounded`,
  }
}

async function writeTake(out: string, samples: Float32Array): Promise<void> {
  const target = path.resolve(out)
  await fs.mkdir(path.dirname(target), { recursive: true })
  await fs.writeFile(target, wavBytes(samples, SAMPLE_RATE))
}

async function readRegionFile(file: string): Promise<string> {
  try {
    return await fs.readFile(file, 'utf8')
  } catch (error) {
    const { targetPath, fragment } = classifyCitation(file)
    if (!fragment || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    const source = await fs.readFile(targetPath, 'utf8')
    const result = parse(source, { eventPolicy: 'none' })
    const bound = result.ast && resolveFragment(result.ast, fragment).binding?.bound
    if (!bound) throw new Error(`spw hear: could not open anchor #${fragment} in ${targetPath}`)
    const region = source.slice(bound.span.start.offset, bound.span.end.offset)
    const checked = parse(region, { eventPolicy: 'none' })
    if (!checked.completeness.complete || checked.completeness.proseFallback || checked.errors.length) {
      throw new Error(`spw hear: the region at #${fragment} in ${targetPath} did not parse whole`)
    }
    return region
  }
}

function printComparison(first: HearTake, aSettings: PairSoundSettings, second: HearTake, bSettings: PairSoundSettings, out: string): void {
  const a = measureClicks(first.clicks, aSettings, first.samples.length)
  const b = measureClicks(second.clicks, bSettings, second.samples.length)
  const band = (settings: PairSoundSettings): string => `${settings.low ?? 300}–${settings.high ?? 3000} Hz`
  console.log(`\ncompare (${a.voice} vs ${b.voice}) → ${out}`)
  console.log(`  metric                     A (${a.voice.padEnd(7)})    B (${b.voice.padEnd(7)})`)
  const row = (label: string, x: string, y: string): void =>
    console.log(`  ${label.padEnd(25)} ${x.padStart(13)}    ${y.padStart(13)}`)
  row('listener band', band(aSettings), band(bSettings))
  row('min in-band share', a.minInBand.toFixed(3), b.minInBand.toFixed(3))
  row('RMS spread (dB)', a.rmsSpreadDb.toFixed(2), b.rmsSpreadDb.toFixed(2))
  row('open 10ms onset', a.openOnset10ms.toFixed(3), b.openOnset10ms.toFixed(3))
  row('close 10ms onset', a.closeOnset10ms.toFixed(3), b.closeOnset10ms.toFixed(3))
  row('open centroid change (Hz)', a.openSlopeHz.toFixed(1), b.openSlopeHz.toFixed(1))
  row('close centroid change (Hz)', a.closeSlopeHz.toFixed(1), b.closeSlopeHz.toFixed(1))
  row('duration (s)', a.durationSec.toFixed(2), b.durationSec.toFixed(2))
}

export async function runSpwHearCli(args: string[]): Promise<void> {
  const split = splitArgs(args)
  const out = split.values.get('--out') ?? split.values.get('-o')
  if (!out) throw new Error('spw hear: --out <file.wav> is required')
  const input = await readLineInput('hear', split, readRegionFile)
  const against = split.values.get('--against')
  if (against === '') throw new Error('spw hear: --against needs a reference file')
  const reference = against === undefined ? undefined : await readRegionFile(path.resolve(against))
  const walk = split.switches.has('--walk')
  if (walk && reference !== undefined) throw new Error('spw hear: choose either --walk or --against')
  const gap = Number(split.values.get('--gap') ?? 0.09)
  if (!Number.isFinite(gap) || gap < 0) throw new Error(`spw hear: --gap ${split.values.get('--gap')} is not a number of seconds`)
  const rate = Number(split.values.get('--rate') ?? DEFAULT_SPEECH_RATE)
  if (!Number.isFinite(rate) || rate < 60 || rate > 600) throw new Error(`spw hear: --rate ${split.values.get('--rate')} must be between 60 and 600 wpm`)
  const phrases = !split.switches.has('--no-phrases')
  const speechClips = new Map<string, Float32Array>()
  const speak: Speak | undefined = split.switches.has('--speak') ? (text) => {
    let clip = speechClips.get(text)
    if (!clip) {
      clip = synthesizeSpeech(text, rate)
      speechClips.set(text, clip)
    }
    return clip
  } : undefined

  const render = (settings: PairSoundSettings): HearTake => {
    if (reference !== undefined) return renderRelativeAudio(reference, input.text, settings, gap, speak)
    if (walk) return renderWalkAudio(input.text, settings, gap, speak)
    if (speak) return renderSpokenInterleavedAudio(input.text, settings, gap, speak)
    return renderBraceAudio(input.text, settings, gap, phrases)
  }
  const options = { relative: reference !== undefined, speak: speak !== undefined }
  const settings = parseEar(split.values.get('--ear'), options)
  const compare = split.values.get('--compare')
  const outB = split.values.get('--out-b') ?? out.replace(/(\.wav)?$/i, '.b.wav')
  if (compare !== undefined && path.resolve(out) === path.resolve(outB)) throw new Error('spw hear: comparison outputs must have different paths')
  const take = render(settings)
  await writeTake(out, take.samples)
  if (input.isLine) console.log(`said: ${spokenLine(input.text).text}`)
  for (const line of take.lines.slice(0, SHOWN)) console.log(line)
  if (take.lines.length > SHOWN) console.log(`  … ${take.lines.length - SHOWN} more`)
  console.log(`${take.description}, voice ${settings.voice ?? 'click'}${speak ? ` + speak(${rate} wpm)` : ''}, ${(take.samples.length / SAMPLE_RATE).toFixed(1)} s → ${out}`)

  if (compare !== undefined) {
    const other = parseEar(compare, options)
    const second = render(other)
    await writeTake(outB, second.samples)
    printComparison(take, settings, second, other, outB)
  }
}
