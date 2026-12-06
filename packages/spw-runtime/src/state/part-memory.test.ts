import { describe, expect, it } from 'vitest'
import { partTable } from '@spwashi/spw-seed'
import { RegisterBank } from './register-bank'
import {
  PART_LENS,
  partHashInBank,
  readRememberedPart,
  rememberedPartKeys,
  rememberParts,
  staleParts,
} from './part-memory'

const SURFACE = [
  '#>contour_field',
  '^concept[summary]{',
  '  ~#claim: "one node unfolds into parts"',
  '  evidence: ~"#signals"',
  '  target: @inference',
  '}',
  'signals{ drift: 0.2 }',
  '?inference[open]{ cue: @signals }',
].join('\n')

describe('part-memory', () => {
  it('stores compiled parts under the part lens and advances phases monotonically without clobbering body values', () => {
    const bank = new RegisterBank()
    const table = partTable(SURFACE)

    // Progressive compilation: lex → parse → semantic → pragmatic
    const [found] = table.compile('concept')
    const [opened] = table.compile('concept{')
    const [body] = table.compile('concept.}')
    const [mode] = table.compile('concept.]')
    const [scene] = table.compile('concept.)')
    const [concept] = table.compile('concept.>')

    rememberParts(bank, [found!])
    expect(bank.keysForLens(PART_LENS)).toEqual(['concept'])
    expect(bank.phaseOf(bank.keysForLens(PART_LENS)[0]!)).toBe('lex')

    rememberParts(bank, [opened!])
    expect(bank.phaseOf(bank.keysForLens(PART_LENS)[0]!)).toBe('parse')

    rememberParts(bank, [body!])
    expect(bank.phaseOf(bank.keysForLens(PART_LENS)[0]!)).toBe('semantic')
    const storedHash = partHashInBank(bank, 'concept')
    expect(storedHash).toBe(body!.hash)

    // Law: a shallower compile never lowers a cell's phase or overwrites its semantic value/hash.
    rememberParts(bank, [found!, opened!])
    expect(bank.phaseOf(bank.keysForLens(PART_LENS)[0]!)).toBe('semantic')
    expect(partHashInBank(bank, 'concept')).toBe(storedHash)
    expect(readRememberedPart(bank, 'concept')?.value).toEqual(body!.value)

    // Sibling mode + pragmatic slots advance to pragmatic while keeping semantic body intact.
    rememberParts(bank, [mode!, scene!, concept!])
    const view = readRememberedPart(bank, 'concept')!
    expect(view.phase).toBe('pragmatic')
    expect(view.hash).toBe(storedHash)
    expect(view.value).toEqual(body!.value)
    expect(view.mode?.frame).toBe('summary')
    expect(view.scene?.anchor).toBe('contour_field')
    expect(view.refs?.map(r => r.part)).toEqual(['signals', 'inference'])
    expect(view.readings).toEqual(['found', 'opened', 'body', 'mode', 'scene', 'concept'])
  })

  it('detects stale semantic parts against a PartTable with zero parses and against recompiled parts', () => {
    const bank = new RegisterBank()
    const initial = partTable(SURFACE)
    rememberParts(bank, [
      ...initial.compile('concept.}'),
      ...initial.compile('signals.}'),
    ])

    // Same text (even shifted by leading comments) is not stale.
    const moved = partTable(`// shifted\n${SURFACE}`)
    expect(staleParts(bank, moved)).toEqual([])
    expect(moved.parses).toBe(0)

    // Edited container is flagged changed with zero parses.
    const edited = partTable(SURFACE.replace('one node unfolds into parts', 'edited claim'))
    const changed = staleParts(bank, edited)
    expect(edited.parses).toBe(0)
    expect(changed).toHaveLength(1)
    expect(changed[0]).toMatchObject({
      partKey: 'concept',
      reason: 'changed',
      storedHash: partHashInBank(bank, 'concept'),
      currentHash: edited.hashOf('concept'),
    })

    // Removed container is flagged missing with zero parses.
    const pruned = partTable(SURFACE.replace('signals{ drift: 0.2 }\n', ''))
    const missing = staleParts(bank, pruned)
    expect(pruned.parses).toBe(0)
    expect(missing).toEqual([
      expect.objectContaining({
        partKey: 'signals',
        reason: 'missing',
        currentHash: null,
      }),
    ])

    // Recompiled CompiledPart[] array also detects stale entries, and re-remembering clears staleness.
    const recompiled = edited.compile('concept.}')
    expect(staleParts(bank, recompiled).map(s => s.partKey)).toEqual(['concept'])
    rememberParts(bank, recompiled)
    expect(staleParts(bank, edited)).toEqual([])
    expect(readRememberedPart(bank, 'concept')?.hash).toBe(edited.hashOf('concept'))
  })

  it('reads remembered parts without bumping LRU lastUsedAt', async () => {
    const bank = new RegisterBank()
    const table = partTable(SURFACE)
    const [key] = rememberParts(bank, table.compile('signals.}'))
    const before = bank.materialize(key!)!.lastUsedAt
    await new Promise(r => setTimeout(r, 5))
    expect(readRememberedPart(bank, 'signals')?.phase).toBe('semantic')
    expect(bank.materialize(key!)!.lastUsedAt).toBe(before)
  })

  it('evicts lex and parse facets before semantic ones under a memory budget', () => {
    const bank = new RegisterBank()
    const table = partTable(SURFACE)
    rememberParts(bank, [
      ...table.compile('signals'),
      ...table.compile('signals{'),
      ...table.compile('signals.}'),
    ])

    const key = bank.keysForLens(PART_LENS)[0]!
    expect(bank.materialize(key)?.phases?.facets.map(f => f.phase)).toEqual(['lex', 'parse', 'semantic'])
    expect(bank.materialize(key)?.phases?.evictable).toBe(true)

    // Budget tight enough to require facet stripping but keep the cell itself.
    const costBefore = bank.memoryPressure().estimatedCost
    bank.setMemoryBudget({ maxCost: Math.max(1, costBefore - 1), preferFacetEviction: true })
    const plan = bank.enforceMemoryBudget()

    expect(plan.facetEvictions).toEqual([
      { key, removedPhases: ['lex', 'parse'], keptPhase: 'semantic' },
    ])
    expect(plan.cellEvictions).toEqual([])
    expect(bank.materialize(key)?.phases?.facets.map(f => f.phase)).toEqual(['semantic'])
    expect(bank.phaseOf(key)).toBe('semantic')
  })

  it('couples resolved local references across remembered parts and survives snapshot/restore', () => {
    const bank = new RegisterBank()
    const table = partTable(SURFACE)
    rememberParts(bank, [
      ...table.compile('concept.}'),
      ...table.compile('concept.>'),
      ...table.compile('signals.}'),
      ...table.compile('inference.}'),
    ], { prefix: 'doc:' })

    expect(rememberedPartKeys(bank, 'doc:')).toEqual(['concept', 'inference', 'signals'])
    const conceptKey = bank.keysForLens(PART_LENS).find(k => k === 'doc:concept')!
    expect(bank.coupledKeys(conceptKey)).toEqual(['doc:inference', 'doc:signals'])

    const restored = RegisterBank.fromSnapshot(bank.snapshot())
    expect(rememberedPartKeys(restored, 'doc:')).toEqual(['concept', 'inference', 'signals'])
    expect(partHashInBank(restored, 'concept', 'doc:')).toBe(partHashInBank(bank, 'concept', 'doc:'))
    expect(restored.coupledKeys(conceptKey)).toEqual(['doc:inference', 'doc:signals'])
    expect(staleParts(restored, partTable(SURFACE), { prefix: 'doc:' })).toEqual([])
  })
})
