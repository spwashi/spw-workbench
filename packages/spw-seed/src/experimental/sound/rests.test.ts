/**
 * Rests from the source's spacing. The laws: each click carries the strongest
 * vacuum crossed since the brace before it, in the lexer's own gap classes; under
 * =rests[gaps] a stronger class waits longer, each class twice the one below;
 * under =rests[even], or with no ear word, the sound is what it was.
 */
import { describe, expect, it } from 'vitest'
import { scanPairLabels } from '../pair-labels'
import { seededRandom } from '../seeded-random'
import { readEarcons } from './earcons'
import { pairSound, renderPairSound } from './pair-sound'
import { REST_SCALE, restsBetween, withRests } from './rests'

const SPACED = ['x{a}', 'x{ a }', 'x{\n a\n}', 'x{\n\n a\n}']
const gaps = readEarcons('^ear{ =rests[gaps] }').settings
const even = readEarcons('^ear{ =rests[even] }').settings

const rendered = (line: string, settings = gaps): Float32Array =>
  renderPairSound(withRests(line, pairSound(scanPairLabels(line), settings)), { settings, phrases: false })

describe('rests', () => {
  it('reads the strongest vacuum crossed since the brace before, as the lexer classes it', () => {
    const closes = SPACED.map((line) => withRests(line, pairSound(scanPairLabels(line))).clicks[1]!.rest)
    expect(closes).toEqual(['tight', 'open', 'cadence', 'episode'])
    // One blank line anywhere between two braces is the episode, whatever else lies between them.
    expect(restsBetween('{ a,\n\n b c }', [0, 11])).toEqual(['tight', 'episode'])
    expect(restsBetween('a b {}', [4, 5])).toEqual(['open', 'tight'])
  })

  it('waits as long as the class says under =rests[gaps]: each class twice the one below', () => {
    const lengths = SPACED.map((line) => rendered(line).length)
    const rate = 44100
    for (let i = 1; i < lengths.length; i++) expect(lengths[i]).toBeGreaterThan(lengths[i - 1]!)
    const scale = Object.values(REST_SCALE)
    expect(scale.slice(1).map((s, i) => s / scale[i]!)).toEqual([2, 2, 2])
    expect(lengths[1]! - lengths[0]!).toBe(Math.round(0.09 * REST_SCALE.open * rate) - Math.round(0.09 * REST_SCALE.tight * rate))
  })

  it('leaves the sound as it was under =rests[even] and with no ear word', () => {
    for (const line of SPACED) {
      const before = renderPairSound(pairSound(scanPairLabels(line)), { phrases: false })
      expect(rendered(line, even)).toEqual(before)
      expect(rendered(line, readEarcons('^ear{}').settings)).toEqual(before)
    }
  })

  it('gives one rest per brace on generated text, garbled text included', () => {
    const rand = seededRandom(20261205)
    const PIECES = ['{', '}', '[', ']', '(', ')', 'a', ' ', '\n', '\n\n', ',', '"', '//', '#>x']
    for (let i = 0; i < 800; i++) {
      let line = ''
      for (let n = 1 + Math.floor(rand() * 16); n > 0; n--) line += PIECES[Math.floor(rand() * PIECES.length)]
      const sound = withRests(line, pairSound(scanPairLabels(line)))
      expect(sound.clicks.every((c) => c.rest !== undefined), line).toBe(true)
    }
  })
})
