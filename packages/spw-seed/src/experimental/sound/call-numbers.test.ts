/** Laws for the call numbers (call-numbers.ts): facets shared exactly, APUPA shelf order, one level. */
import { describe, expect, it } from 'vitest'
import { rms } from './measure'
import { MUSICAL_SOUND_SCHEMA } from './musical-sound'
import { callNumberStamp, compareCallNumbers, renderCallNumberStamp } from './call-numbers'

const RATE = 44100

describe('faceted acoustic call numbers (slotHash × PMEST)', () => {
  it('shares exact musical facets whenever two lines share Spw slots, and re-arranges cleanly under a new seed', () => {
    const soupWarm = callNumberStamp('soup[warm]{beans, salt}(kitchen)<food>')
    const soupCold = callNumberStamp('soup[cold]{broth}(pantry)<food>')
    const breadWarm = callNumberStamp('bread[warm]{flour, yeast}(oven)<food>')
    const theorem = callNumberStamp('proof[strict]{lemma; qed}(paper)<math>')

    expect(soupWarm.schema).toBe(MUSICAL_SOUND_SCHEMA)
    // Shared <food> -> identical modal scale
    expect(soupWarm.scaleName).toBe(soupCold.scaleName)
    expect(soupWarm.scaleName).toBe(breadWarm.scaleName)
    // Shared word 'soup' -> identical melodic degrees and root
    expect(soupWarm.degrees).toEqual(soupCold.degrees)
    expect(soupWarm.rootHz).toBe(soupCold.rootHz)
    // Shared [warm] -> identical spectral brightness
    expect(soupWarm.brightness).toBe(breadWarm.brightness)

    // APUPA shelf order: soupWarm vs soupCold (word + concept shared -> umbral),
    // soupWarm vs breadWarm (concept + mode shared -> penumbral),
    // soupWarm vs theorem (0 shared -> alien).
    expect(compareCallNumbers(soupWarm, soupCold).zone).toBe('umbral')
    expect(compareCallNumbers(soupWarm, breadWarm).zone).toBe('penumbral')
    expect(compareCallNumbers(soupWarm, theorem).zone).toBe('alien')

    // Seed transposition preserves exact facet rhymes while re-orchestrating:
    const s1 = callNumberStamp('soup[warm]{beans}<food>', { seed: 'cobalt' })
    const s2 = callNumberStamp('soup[cold]{broth}<food>', { seed: 'cobalt' })
    expect(s1.degrees).toEqual(s2.degrees)
    expect(s1.scaleName).toBe(s2.scaleName)

    const samples = renderCallNumberStamp(soupWarm, RATE)
    expect(samples.length).toBeGreaterThan(Math.round(0.2 * RATE))
    expect(20 * Math.log10(rms(samples))).toBeCloseTo(-20, 1)
  })
})
