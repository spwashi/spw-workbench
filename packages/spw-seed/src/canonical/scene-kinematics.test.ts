import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  buildGeometryField,
  detectGeometricResonances,
  facet,
  formatGeometryFieldAsSpw,
  formatGeometrySpw,
  formatGranularityAsSpw,
  formatResonanceAsSpw,
  formatSceneKinematicsSpw,
  formatSpwCard,
  inspectGeometry,
  measureSceneKinematics,
  parse,
  resolveGranularity,
} from '../index'

function assertParsesCleanly(spwSource: string, label: string): void {
  const res = parse(spwSource, { eventPolicy: 'diagnostics' })
  expect(res.errors, `${label} parse errors`).toEqual([])
  expect(res.warnings, `${label} parse warnings`).toEqual([])
  expect(res.ast?.expression.type, `${label} prose fallback`).not.toBe('Prose')
}

describe('Card Law & in-place scene kinematics', () => {
  it('enforces the Card Law across spw-card, form_geometry, resonance, field, and granularity emitters', () => {
    const trickyCard = formatSpwCard('tricky', [
      facet.atom('neg', -24),
      facet.atom('unit', '280ms'),
      facet.list('targets', ['docs/theory/lib/spw-v0.1.0-alpha', '00c6a56e']),
      facet.list('slash/key', ['a/b:10', 'https://spw.quest']),
    ])
    assertParsesCleanly(trickyCard, 'formatSpwCard tricky')

    const sample = readFileSync('.agents/plans/living-language-kinematics/living-language-kinematics.spw', 'utf8')
    const geom = inspectGeometry(sample)
    assertParsesCleanly(formatGeometrySpw(geom, '.agents/plans/living-language-kinematics/living-language-kinematics.spw'), 'formatGeometrySpw')

    const reso = detectGeometricResonances(sample)
    assertParsesCleanly(formatResonanceAsSpw(reso, 'living-language-kinematics.spw'), 'formatResonanceAsSpw')

    const field = buildGeometryField([{ uri: 'living-language-kinematics.spw', text: sample }])
    assertParsesCleanly(formatGeometryFieldAsSpw(field), 'formatGeometryFieldAsSpw')

    const grain = resolveGranularity({ dialect: 'Spw.b' })
    assertParsesCleanly(formatGranularityAsSpw(grain), 'formatGranularityAsSpw')
  })

  it('distinguishes ballistic, orbital, crystallized, and X-clean standalone spell scenes', () => {
    const xSpell = [
      '#>morning',
      '<attention>(timeline)[quiet]{',
      '  ~notice',
      '  ?hold',
      '  !write',
      '}',
      '?["What turns a note into an instrument?"]{',
      '  ~felt: "prose explains; braces hold"',
      '  ~yours: _',
      '  $%[reach, return]',
      '}',
    ].join('\n')
    const spellReport = measureSceneKinematics(xSpell)
    expect(spellReport.channels.xPost.clean).toBe(true)
    expect(spellReport.channels.xPost.replyHoles).toBe(1)
    expect(spellReport.velocity).toBeGreaterThan(1.0)
    assertParsesCleanly(formatSceneKinematicsSpw(spellReport), 'xSpell kinematics card')

    const noisyX = '#active $ask @door ~#goal: "noisy"'
    const noisyReport = measureSceneKinematics(noisyX)
    expect(noisyReport.channels.xPost.clean).toBe(false)
    expect(noisyReport.channels.xPost.hashtags).toEqual(['#active', '#goal'])
    expect(noisyReport.channels.xPost.cashtags).toEqual(['$ask'])
    expect(noisyReport.channels.xPost.mentions).toEqual(['@door'])

    const hearthOrbit = [
      '#>beat_1',
      '<spore_baker>(oven_chamber)[hearth]{ =seed: 1084, =stylize: 150, *boule: "rye", ~pollen }',
      '#>beat_2',
      '<spore_baker>(oven_chamber)[biolume]{ =seed: 1084, =stylize: 150, *boule: "rye", pollen~! }',
    ].join('\n')
    const orbitReport = measureSceneKinematics(hearthOrbit)
    expect(orbitReport.beatCount).toBe(2)
    expect(orbitReport.slotPersistence).toBeGreaterThan(0.4)
    expect(orbitReport.beatDisplacement).toBeGreaterThan(0)
    expect(orbitReport.regime).toBe('orbital')
    expect(orbitReport.channels.midjourney.ready).toBe(true)
    expect(orbitReport.channels.midjourney.concepts).toContain('spore_baker')
    assertParsesCleanly(formatSceneKinematicsSpw(orbitReport), 'hearthOrbit kinematics card')

    const crystallizedCanon = [
      '#>canon_lock',
      '^["registry"]{',
      '  version: "1.0"',
      '  schema: "spw.canon/1"',
      '  =authority: "verified"',
      '  *state: "sealed"',
      '  $lock: "sha256"',
      '}',
    ].join('\n')
    const crystalReport = measureSceneKinematics(crystallizedCanon)
    expect(crystalReport.inertia).toBeGreaterThan(0.7)
    expect(crystalReport.regime).toBe('crystallized')
  })
})
