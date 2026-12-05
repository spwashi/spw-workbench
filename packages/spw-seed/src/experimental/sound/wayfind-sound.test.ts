/**
 * The wayfind voice and wayfinding helpers, held to objective sample measures
 * and structural laws from docs/theory/spw/wayfinding.spw.
 */
import { describe, expect, it } from 'vitest'
import { BRACE_CLOSE, scanPairLabels, type BraceKind } from '../pair-labels'
import { bandShare, contourSlope, halfEnergyAt, onsetShare, rms, spectralCentroid, spectralDistance, spectrum } from './measure'
import { MODAL_LEVEL_DB, labelPhrase as modalLabelPhrase } from './modal-sound'
import { PAIR_SOUND, pairSound, renderClick, type PairClick, type PairSoundSettings } from './pair-sound'
import { readEarcons, writeEarcons } from './earcons'
import {
  WAYFIND_TEXTURES,
  mediumCutoff,
  spanEchoLag,
  wayfindEvents,
  wayfindLabelPhrase,
} from './wayfind-sound'
import { ADDRESS_SCHEMA, addressAt } from '../address'
import { LINE_FIXTURES } from '../../line/fixtures'
import { seededRandom } from '../seeded-random'
import { SAID_WITH_CLICKS_SCHEMA, caretWalkCues, saidWithClicks } from './wayfind'

const RATE = 44100
const WAYFIND: PairSoundSettings = { ...PAIR_SOUND, voice: 'wayfind' }
const KINDS: BraceKind[] = ['{', '[', '(']
// The spoken reader's generator pieces (spoken.test.ts), garbled text included.
const PIECES = ['home', 'seed', 'water', 'kept_place', '_a', 'a_', '~', '#', '.', '?', '!', '*', '&', '@', '^', '$', '%', '=', '#>', '{', '}', '[', ']', '(', ')', '<', '>', ',', ';', '~>', ':', ' ', ' ', '"', 'x: ', '12', '..']

function clickAt(kind: BraceKind, depth: number, edge: 'open' | 'close', label = '', settings = WAYFIND): PairClick {
  const inner = label ? `${kind}_${label} x ${BRACE_CLOSE[kind]}_${label}` : `${kind} x ${BRACE_CLOSE[kind]}`
  const text = `${`${kind} `.repeat(depth)}${inner}${` ${BRACE_CLOSE[kind]}`.repeat(depth)}`
  return pairSound(scanPairLabels(text), settings).clicks.find((c) => c.depth === depth && c.edge === edge && (c.label ?? '') === label)!
}

describe('the wayfind voice (=voice[wayfind])', () => {
  it('can leave names to speech without silencing the crossing in either modeled voice', () => {
    const click = clickAt('{', 1, 'open', 'pot')
    for (const voice of ['modal', 'wayfind'] as const) {
      const ear = `^ear{ =voice[${voice}] =labels[off] }`
      const off = readEarcons(ear).settings
      const melody = readEarcons(`^ear{ =voice[${voice}] =labels[melody] }`, off).settings
      expect(writeEarcons(off)).toBe(ear)
      const crossing = renderClick(click, RATE, off)
      expect(rms(crossing)).toBeGreaterThan(0)
      expect(crossing).toEqual(renderClick({ ...click, label: undefined }, RATE, off))
      expect(crossing.length).toBeLessThan(renderClick(click, RATE, melody).length)
    }
  })

  it('is chosen only by =voice[wayfind] and keeps PAIR_SOUND and ^ear{} unchanged', () => {
    const click = clickAt('{', 1, 'open', 'pot', PAIR_SOUND)
    const baseline = renderClick(click, RATE, PAIR_SOUND)
    expect(renderClick(click, RATE, readEarcons('^ear{}').settings)).toEqual(baseline)
    expect(renderClick(click, RATE, WAYFIND)).not.toEqual(baseline)
    // Deterministic across repeated renders (seeded excitation PRNG).
    expect(renderClick(click, RATE, WAYFIND)).toEqual(renderClick(click, RATE, WAYFIND))
  })

  it('keeps every kind apart across depths and defines a glass texture for < >', () => {
    expect(WAYFIND_TEXTURES['<'].name).toBe('glass')
    expect(WAYFIND_TEXTURES['<'].excitation).toBe('ping')
    const spectra = KINDS.flatMap((kind) =>
      Array.from({ length: 7 }, (_, depth) => ({
        kind,
        spec: spectrum(renderClick(clickAt(kind, depth, 'open'), RATE, WAYFIND), RATE),
      })),
    )
    let nearest = Infinity
    for (let i = 0; i < spectra.length; i++) {
      for (let j = i + 1; j < spectra.length; j++) {
        if (spectra[i].kind !== spectra[j].kind) {
          nearest = Math.min(nearest, spectralDistance(spectra[i].spec, spectra[j].spec))
        }
      }
    }
    expect(nearest).toBeGreaterThan(0.229)
  })

  it('holds every bare click mostly inside 300 to 3,000 Hz across depths 0 to 6', () => {
    for (const kind of KINDS) {
      for (let depth = 0; depth <= 6; depth++) {
        const s = renderClick(clickAt(kind, depth, 'open'), RATE, WAYFIND)
        expect(bandShare(s, 300, 3000, RATE), `${kind} depth ${depth}`).toBeGreaterThan(0.5)
      }
    }
  })

  it('levels every click to one RMS with peak headroom', () => {
    const levels: number[] = []
    for (const kind of KINDS) {
      for (const depth of [0, 3, 6]) {
        for (const label of ['', 'pot', 'thursday']) {
          for (const edge of ['open', 'close'] as const) {
            const s = renderClick(clickAt(kind, depth, edge, label), RATE, WAYFIND)
            levels.push(20 * Math.log10(rms(s)))
            expect(Math.max(...s.map(Math.abs))).toBeLessThan(0.995)
          }
        }
      }
    }
    expect(Math.max(...levels) - Math.min(...levels)).toBeLessThan(1.2)
    expect(Math.abs(levels[0] - MODAL_LEVEL_DB)).toBeLessThan(1)
  })

  it('gives opens a rising contour and closes a damped, falling contour', () => {
    for (const kind of KINDS) {
      const open = clickAt(kind, 1, 'open')
      const close = clickAt(kind, 1, 'close')
      const [openEv] = wayfindEvents(open, WAYFIND)
      const [closeEv] = wayfindEvents(close, WAYFIND)
      expect(openEv.endHertz).toBeGreaterThan(openEv.startHertz)
      expect(closeEv.endHertz).toBeLessThan(closeEv.startHertz)

      const openSamples = renderClick(open, RATE, WAYFIND)
      const closeSamples = renderClick(close, RATE, WAYFIND)
      expect(onsetShare(closeSamples, 0.01, RATE), kind).toBeGreaterThan(0.5)
      expect(halfEnergyAt(closeSamples), kind).toBeLessThan(halfEnergyAt(openSamples))
      // Open contour slope is higher (more rising) than close contour slope.
      expect(contourSlope(openSamples, RATE), kind).toBeGreaterThan(contourSlope(closeSamples, RATE))
    }
  })

  it('muffles deeper containers through the medium filter (lower spectral centroid at greater depth)', () => {
    expect(mediumCutoff(0)).toBeGreaterThan(mediumCutoff(1))
    expect(mediumCutoff(1)).toBeGreaterThan(mediumCutoff(3))
    expect(mediumCutoff(3)).toBeGreaterThan(mediumCutoff(6))
    for (const kind of KINDS) {
      const shallow = spectralCentroid(renderClick(clickAt(kind, 0, 'open'), RATE, WAYFIND), RATE)
      const deep = spectralCentroid(renderClick(clickAt(kind, 5, 'open'), RATE, WAYFIND), RATE)
      expect(deep, kind).toBeLessThan(shallow)
    }
  })

  it('distinguishes interior edits (cat vs cut) and shared ends (thursday vs topography) where modal collided', () => {
    // Confirm the documented modal collision on cat vs cut:
    expect(modalLabelPhrase('cat')).toEqual(modalLabelPhrase('cut'))
    // Wayfind resolves both pairs distinctly:
    expect(wayfindLabelPhrase('cat')).not.toEqual(wayfindLabelPhrase('cut'))
    expect(wayfindLabelPhrase('thursday')).not.toEqual(wayfindLabelPhrase('topography'))
    // Case-insensitive and deterministic:
    expect(wayfindLabelPhrase('Thursday')).toEqual(wayfindLabelPhrase('thursday'))
    // Mirroring: close plays open's notes in reverse order after strike.
    const [open, close] = pairSound(scanPairLabels('{_pot beans }_pot'), WAYFIND).clicks
    const openNotes = wayfindEvents(open, WAYFIND).filter((e) => e.role === 'note').map((e) => e.startHertz)
    const closeNotes = wayfindEvents(close, WAYFIND).filter((e) => e.role === 'note').map((e) => e.startHertz)
    expect(closeNotes).toEqual([...openNotes].reverse())
  })

  it('adds a span echo on multi-line opens when %echo is set, and leaves single-line opens unchanged', () => {
    const withEcho = readEarcons('^ear{ =voice[wayfind] %echo[0.6] }').settings
    expect(writeEarcons(withEcho)).toBe('^ear{ =voice[wayfind] %echo[0.6] }')

    // Monotonic lag up to ceiling:
    expect(spanEchoLag(0)).toBe(0)
    expect(spanEchoLag(5)).toBeGreaterThan(spanEchoLag(1))
    expect(spanEchoLag(40)).toBeGreaterThan(spanEchoLag(5))
    expect(spanEchoLag(1000)).toBeLessThanOrEqual(0.18)

    // Single-line open renders identically with or without %echo:
    const single = pairSound(scanPairLabels('{ a }'), withEcho).clicks[0]
    expect(renderClick(single, RATE, withEcho)).toEqual(renderClick(single, RATE, WAYFIND))

    // Multi-line open includes an echo event and extends sample length:
    const multi = pairSound(scanPairLabels('{\n a\n b\n c\n d\n}'), withEcho).clicks[0]
    expect(wayfindEvents(multi, withEcho).some((e) => e.role === 'echo')).toBe(true)
    expect(renderClick(multi, RATE, withEcho).length).toBeGreaterThan(renderClick(multi, RATE, WAYFIND).length)
  })
})

describe('wayfinding structural helpers', () => {
  it('addressAt returns the nearest #> anchor and enclosing pair names, outermost first', () => {
    const doc = [
      '#>plan_spoken_form',
      '^["open"]{',
      '  ?soup(warm){_pot beans, salt }_pot',
      '}',
    ].join('\n')
    const beansAt = doc.indexOf('beans')
    const addr = addressAt(doc, beansAt)
    expect(addr.schema).toBe(ADDRESS_SCHEMA)
    expect(addr.anchor).toBe('plan_spoken_form')
    expect(addr.containers.map((c) => c.name)).toEqual(['open', 'pot'])
    expect(addr.text).toBe('#>plan_spoken_form › open › pot')
  })

  it('saidWithClicks keeps every click between clauses, after what is written before it, beside its own clause and in written order', () => {
    // Clauses come in said order, not written order: a join's "list of 2" is said before its items.
    const said = (line: string): string =>
      saidWithClicks(line).items.map((i) => (i.kind === 'click' ? `«${i.click.edge}»` : i.clause.says)).join(' ')
    expect(said('home{a{b}, c[d]}')).toBe('home «open» definition list of 2 a «open» definition b «close» c «open» mode d «close» end home «close»')

    const rand = seededRandom(20261204)
    const generated = Array.from({ length: 1500 }, () => {
      let line = ''
      for (let n = 1 + Math.floor(rand() * 14); n > 0; n--) line += PIECES[Math.floor(rand() * PIECES.length)]
      return line
    })
    const lines = [...LINE_FIXTURES.map((f) => f.line), '^kept[thursday]{ ?soup(warm){_pot beans, salt }_pot }', '[x] a{ b{ (y) } }', ...generated]
    for (const line of lines) {
      const merged = saidWithClicks(line, { settings: WAYFIND })
      expect(merged.schema).toBe(SAID_WITH_CLICKS_SCHEMA)
      const at = new Map<unknown, number>(merged.items.map((item, k) => [item.kind === 'click' ? item.click : item.clause, k]))
      expect(merged.items.filter((i) => i.kind === 'clause').map((i) => i.kind === 'clause' && i.clause)).toEqual(merged.clauses)
      const clicks = merged.items.flatMap((i) => (i.kind === 'click' ? [i] : []))
      expect(clicks.map((c) => c.click), line).toEqual(merged.clicks)
      for (const { click, pairName } of clicks) {
        if (click.paired) expect(pairName, line).toBeTruthy()
        for (const clause of merged.clauses) {
          if (clause.end <= clause.start) continue
          const before = at.get(click)! < at.get(clause)!
          // After every clause that ends at or before its brace.
          if (clause.end <= click.at) expect(before, `${line} @${click.at} ${clause.role}`).toBe(false)
          // Beside the clause that holds its brace, an open before and a close after, unless an earlier clause or brace puts it later.
          if (clause.start <= click.at && click.at < clause.end && before !== (click.edge === 'open')) {
            const later = (other: unknown): boolean => at.get(other)! > at.get(clause)!
            const pushed = merged.clauses.some((d) => d.end > d.start && d.end <= click.at && later(d)) || merged.clicks.some((c) => c.at < click.at && later(c))
            expect(pushed, `${line} @${click.at} ${clause.role}`).toBe(true)
          }
        }
      }
    }
  })

  it('caretWalkCues walks every brace crossing and tracks addresses along the line', () => {
    const steps = caretWalkCues('[x] a{ b{ (y) } }', WAYFIND)
    expect(steps.length).toBeGreaterThanOrEqual(6)
    expect(steps[0].enteredNames).toHaveLength(1)
    const deepest = steps.find((s) => s.address.containers.length === 3)
    expect(deepest?.address.containers.map((c) => c.name)).toEqual(['a', 'b', 'scene 1 of 1'])
    expect(steps[steps.length - 1].address.containers).toEqual([])
  })
})
