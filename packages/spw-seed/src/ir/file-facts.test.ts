import { describe, expect, it } from 'vitest'
import {
  extractFileFacts,
  factsDeclaresAnchor,
  FILE_FACTS_PARSER_VERSION,
  FILE_FACTS_SCHEMA,
  FileFactsStore,
  RESIDUE_SCHEMA,
} from './file-facts'

describe('FileFactsIR & ResidueIR', () => {
  it('extracts anchors, aliases, path citations, claims, %measures, wonders, and residue in one pass', () => {
    const source = [
      '#>surface_root',
      '#:operation contract',
      '@target: ~"./target.spw#sec"',
      '^"summary"{',
      '  claim: "immutable syntax facts stay separate from view state"',
      '  %mass[4]',
      '  ?{ "what waits on target?" }',
      '  @target/part',
      '}',
      '>>[2026-12-27] note — dated entry',
      '>> note — undated entry',
    ].join('\n')

    const facts = extractFileFacts(source)
    expect(facts.schema).toBe(FILE_FACTS_SCHEMA)
    expect(facts.parserVersion).toBe(FILE_FACTS_PARSER_VERSION)
    expect(facts.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(facts.anchors.map(a => `${a.kind}:${a.name}`)).toEqual(
      expect.arrayContaining(['anchor:surface_root', 'frame:summary', 'binding:claim']),
    )
    expect(factsDeclaresAnchor(facts, 'surface_root')).toBe(true)
    expect(factsDeclaresAnchor(facts, 'summary')).toBe(true)
    expect(factsDeclaresAnchor(facts, 'claim')).toBe(true)
    expect(factsDeclaresAnchor(facts, 'missing')).toBe(false)

    expect(facts.aliases).toHaveLength(1)
    expect(facts.aliases[0]).toMatchObject({
      name: 'target',
      rawTarget: './target.spw#sec',
      targetPath: './target.spw',
      fragment: 'sec',
      kind: 'file',
      line: 3,
    })
    expect(facts.pathCitations).toHaveLength(1)
    expect(facts.references.map(r => [r.raw, r.isDeclaration])).toEqual([
      ['target', true],
      ['target/part', false],
    ])
    expect(facts.claims).toHaveLength(1)
    expect(facts.claims[0]?.key).toBe('claim')
    expect(facts.measures.map(m => m.name)).toContain('%mass')
    expect(facts.wonders).toHaveLength(1)

    expect(facts.residue.schema).toBe(RESIDUE_SCHEMA)
    expect(facts.residue.complete).toBe(true)
    expect(facts.residue.proseFallback).toBe(false)
    expect(facts.residue.malformedAxes).toHaveLength(1)
    expect(facts.residue.malformedAxes[0]).toMatchObject({ axis: 'operation', value: 'contract' })
    expect(facts.residue.undatedStreamEntries).toHaveLength(1)
    expect(facts.residue.undatedStreamEntries[0]?.line).toBe(11)
  })

  it('captures open holes and prose fallback inside ResidueIR', () => {
    const holeFacts = extractFileFacts('outer{open')
    expect(holeFacts.residue.complete).toBe(false)
    expect(holeFacts.residue.openHoles).toHaveLength(1)
  })

  it('caches immutable FileFactsIR by content hash while invalidating dependent alias resolutions on target edit', () => {
    const store = new FileFactsStore()
    const referringSource = '@target: ~"./b.spw#sec"\n^"a"{ @target }\n'

    // Cold extract
    const first = store.getOrExtract(referringSource)
    expect(first.hit).toBe(false)
    // Warm hit for byte-identical content (e.g. second pass or sibling copy)
    const second = store.getOrExtract(referringSource)
    expect(second.hit).toBe(true)
    expect(second.facts).toBe(first.facts)

    // Record path-dependent alias resolution from a.spw -> b.spw
    store.setAliasResolution('/repo/a.spw', 'target', '/repo/b.spw', { exists: true, anchorExists: true })
    expect(store.getAliasResolution('/repo/a.spw', 'target')?.value).toEqual({ exists: true, anchorExists: true })

    // Target b.spw changes while a.spw stays byte-identical:
    // dependent alias resolution is invalidated, yet a.spw's syntax FileFactsIR still hits cache.
    const invalidated = store.invalidateTarget('/repo/b.spw')
    expect(invalidated).toEqual(['/repo/a.spw'])
    expect(store.getAliasResolution('/repo/a.spw', 'target')).toBeUndefined()

    const third = store.getOrExtract(referringSource)
    expect(third.hit).toBe(true)
    expect(store.stats()).toMatchObject({ hits: 2, misses: 1, aliasDependencies: 0, targetInvalidations: 1 })
  })
})
