import { describe, expect, it } from 'vitest'
import { parse } from '../parser'
import { particleMix } from './particles'
import {
  analyzeCorpusParticles,
  analyzeParticleField,
  formatParticleEcologySpw,
  formatParticleFieldSpw,
} from './particle-theory'

describe('Particle Theory — token-true mix, couplets, dual scope, hazards, and Shannon ecology', () => {
  it('separates ~#field aspect from ~#name(...) readings and ignores quoted/commented ~#', () => {
    const src = `
# Comment mentioning ~#fake_comment_aspect
#>root_anchor
#:layer #!semantics ~#lens(formal structure)

^["card"]{
 ~#goal: "Discuss ~#quoted_aspect without counting it"
 ~#status: "active"
}
`
    const parsed = parse(src)
    const mix = particleMix(parsed.ast ?? null, src, parsed.tokens)
    expect(mix.deixis).toBe(1)
    expect(mix.case).toBe(1)
    expect(mix.mood).toBe(1)
    expect(mix.aspect).toBe(2) // only ~#goal and ~#status!
    expect(mix.reading).toBe(1) // ~#lens(formal structure)
  })

  it('tracks header vs frame_head slots, enclosing frames, couplets, stances, and silence hazards', () => {
    const src = `
#>dup_anchor
#:layer #!pragmatics

^["claim_box"]{
 #:claim #!settled ~#lens(evidence)
 statement: "Measured."
 $#probe_tag
}

#>dup_anchor
^["second"]{
 x: #!3
}

#:dangling_tail
`
    const field = analyzeParticleField(src, { uri: 'sample.spw' })
    expect(field.couplets).toEqual([
      { lens: 'layer', focus: 'pragmatics', reading: null, slot: 'header', line: 3 },
      { lens: 'claim', focus: 'settled', reading: 'evidence', slot: 'frame_head', line: 6 },
    ])
    expect(field.runs[1]?.enclosingLabel).toBe('^["claim_box"]')
    expect(field.counts.exoticStance).toBeGreaterThanOrEqual(1)

    const hazardKinds = field.hazards.map((h) => h.kind)
    expect(hazardKinds).toContain('duplicate_anchor')
    expect(hazardKinds).toContain('unbound_particle')
    expect(hazardKinds).toContain('digit_particle')

    const card = formatParticleFieldSpw(field)
    expect(parse(card).errors).toHaveLength(0)
  })

  it('computes Shannon bits, PMI lift, and emergent couplet clusters without hardcoded genre names', () => {
    const f1 = analyzeParticleField('#>a\n#:layer #!semantics\n#:form #!glossary\n^["x"]{ a: 1 }', { uri: 'a.spw' })
    const f2 = analyzeParticleField('#>b\n#:layer #!semantics\n#:form #!glossary\n^["x"]{ b: 2 }', { uri: 'b.spw' })
    const f3 = analyzeParticleField('#>c\n#:layer #!pragmatics\n#:form #!protocol\n^["x"]{ c: 3 }', { uri: 'c.spw' })
    const f4 = analyzeParticleField('#>d\n#:layer #!pragmatics\n#:form #!trail\n^["x"]{ d: 4 }', { uri: 'd.spw' })

    const ecology = analyzeCorpusParticles([f1, f2, f3, f4])
    const layerMetrics = ecology.lenses.find((l) => l.lens === 'layer')!
    const formMetrics = ecology.lenses.find((l) => l.lens === 'form')!

    expect(layerMetrics.bits).toBe(1) // 2 semantics vs 2 pragmatics = 1.000 bit
    expect(formMetrics.bits).toBe(1.5) // 2 glossary, 1 protocol, 1 trail = 1.500 bits
    expect(ecology.liftEdges[0]?.lift).toBeGreaterThan(1.5)
    expect(ecology.clusters[0]?.surfaceCount).toBe(2)
    expect(ecology.clusters[0]?.signature).toEqual(['form=glossary', 'layer=semantics'])

    const card = formatParticleEcologySpw(ecology)
    expect(parse(card).errors).toHaveLength(0)
  })
})
