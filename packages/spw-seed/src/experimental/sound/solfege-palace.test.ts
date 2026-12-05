/** Laws for solfege and the memory palace (solfege-palace.ts): distinct vocables, one level, masked pegs as rests. */
import { describe, expect, it } from 'vitest'
import { rms } from './measure'
import { clozePalace, renderClozePalaceAudio, renderSolfegeAudio, spwSolfege } from './solfege-palace'

const RATE = 44100

describe('Spw solfege and the cloze memory palace', () => {
  it('maps operators and container walls to distinct subvocalizable vocables and formant spectra', () => {
    const tokens = spwSolfege('!{ ~[ ?( <x> ) ] }')
    const syllables = tokens.map((t) => t.syllable)
    // !{ -> tah, ~[ -> shee, ?( -> hoh, < -> bai
    expect(syllables.slice(0, 4)).toEqual(['tah', 'shee', 'hoh', 'bai'])
    const closes = syllables.slice(-4)
    expect(closes).toEqual(['ait', 'oht', 'eet', 'aht'])

    const audio = renderSolfegeAudio(tokens, RATE)
    expect(audio.length).toBeGreaterThan(Math.round(0.5 * RATE))
    expect(20 * Math.log10(rms(audio))).toBeCloseTo(-19, 1)
  })

  it('builds a 4-tier PMEST memory palace and turns masked pegs into rhythmic rests', () => {
    const colonSurface = [
      '#:domain #!information_science',
      '#>information_science_ko_colon',
      '^["pmest"]{',
      '  personality: "the core subject"',
      '  matter: "material or property"',
      '  energy: "action or process"',
      '  space: "place"',
      '  time: "period"',
      '}',
    ].join('\n')

    const full = clozePalace(colonSurface)
    const masked = clozePalace(colonSurface, { clozeIndices: [2] }) // mask 'energy'

    expect(full.anchor).toBe('information_science_ko_colon')
    expect(full.domain).toBe('information_science')
    expect(full.room).toBe('pmest')
    expect(full.pegs.map((p) => p.key)).toEqual(['personality', 'matter', 'energy', 'space', 'time'])
    expect(masked.pegs[2].cloze).toBe(true)

    const fullAudio = renderClozePalaceAudio(full, RATE)
    const maskedAudio = renderClozePalaceAudio(masked, RATE)
    expect(fullAudio.length).toBe(maskedAudio.length)

    // Inside peg 2's window (after the cue tick), the cloze version drops to just the quiet room drone:
    const peg = masked.pegs[2]
    const winStart = Math.round((peg.atSec + 0.03) * RATE)
    const winEnd = Math.round((peg.atSec + peg.durationSec - 0.02) * RATE)
    expect(rms(maskedAudio.subarray(winStart, winEnd))).toBeLessThan(rms(fullAudio.subarray(winStart, winEnd)) * 0.45)
  })
})
