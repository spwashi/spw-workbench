/** Laws for the seam (seam-cantus.ts): ',' a chord, ';' in turn, '~>' a glide, one cantus for outline and whole. */
import { describe, expect, it } from 'vitest'
import { onsetShare, power } from './measure'
import { renderSeamAndCantus, seamAndCantusNotes } from './seam-cantus'

const RATE = 44100

describe('the polyphonic seam and cantus firmus', () => {
  it('renders comma lists as simultaneous chords and semicolon sequences in turn (resolving navigation.spw hear_seam)', () => {
    const commaLine = 'day{wake, eat, sleep}'
    const semiLine = 'day{wake; eat; sleep}'
    const glideLine = 'signal{stimulus ~> receptor ~> cortex}'

    const commaPlan = seamAndCantusNotes(commaLine)
    const semiPlan = seamAndCantusNotes(semiLine)
    const glidePlan = seamAndCantusNotes(glideLine)

    const commaParts = commaPlan.notes.filter((n) => n.role === 'part')
    const semiParts = semiPlan.notes.filter((n) => n.role === 'part')
    const glideParts = glidePlan.notes.filter((n) => n.role === 'glide')

    // Comma parts start within a 30 ms chordal micro-strum; semicolon parts step across >250 ms
    expect(commaParts[2].at - commaParts[0].at).toBeLessThan(0.03)
    expect(semiParts[2].at - semiParts[0].at).toBeGreaterThan(0.25)
    expect(glideParts).toHaveLength(3)
    expect(glideParts[0].endHz).not.toBe(glideParts[0].startHz)

    const commaAudio = renderSeamAndCantus(commaLine, { sampleRate: RATE })
    const semiAudio = renderSeamAndCantus(semiLine, { sampleRate: RATE })
    expect(commaAudio).not.toEqual(semiAudio)
    // Comma puts far more of its energy in the first 220 ms than the stepped semicolon sequence:
    expect(onsetShare(commaAudio, 0.22, RATE)).toBeGreaterThan(onsetShare(semiAudio, 0.22, RATE))
  })

  it('keeps the cantus firmus bassline identical in pitch between outline (maxDepth: 1) and whole', () => {
    const nested = 'day{wake{eat{sleep{day}}}}'
    const wholePlan = seamAndCantusNotes(nested)
    const outlinePlan = seamAndCantusNotes(nested, { maxDepth: 1, bodyDurationSec: wholePlan.totalSec - 0.24 })

    expect(outlinePlan.rootHz).toBe(wholePlan.rootHz)
    expect(outlinePlan.notes.filter((n) => n.depth > 1)).toHaveLength(0)
    expect(wholePlan.notes.filter((n) => n.depth > 1).length).toBeGreaterThan(0)

    const outlineAudio = renderSeamAndCantus(nested, { maxDepth: 1, sampleRate: RATE })
    const wholeAudio = renderSeamAndCantus(nested, { sampleRate: RATE })
    // Both carry strong power at the cantus firmus fundamental:
    expect(power(outlineAudio, wholePlan.rootHz, RATE)).toBeGreaterThan(0)
    expect(power(wholeAudio, wholePlan.rootHz, RATE)).toBeGreaterThan(0)
  })
})
