import { describe, expect, it } from 'vitest'
import { compareResonanceRegions, readResonanceRegion, regionResonance, resonanceClicks } from './region-resonance'

describe('region resonance', () => {
  it('keeps shared identifiers, pairs moved containers, and hears a change of kind', () => {
    const result = regionResonance(
      'root{ hall{_hall task{ work } }_hall marker[yes] }',
      'root{ marker{ yes } task{ new_work } lamp[on] }',
    )
    expect(result.relations?.map((item) => item.kind)).toEqual(['shared', 'removed', 'moved', 'changed-kind', 'added'])
    const moved = result.relations?.find((item) => item.kind === 'moved')
    expect(moved && resonanceClicks(moved).map(({ label, edge, depth }) => [label, edge, depth])).toEqual([
      ['task', 'close', 2], ['task', 'open', 1],
    ])
    const changed = result.relations?.find((item) => item.kind === 'changed-kind')
    expect(changed && resonanceClicks(changed).map(({ kind }) => kind)).toEqual(['[', '{'])
  })

  it('preserves typed chapter spellings and does not treat anonymous braces as identifiers', () => {
    const result = regionResonance('^chapter[16]{ x }\n{ y }', '^chapter[17]{ x }\n{ z }')
    expect(result.reference.containers.map(({ identifier }) => identifier)).toEqual(['chapter[16]', 'chapter[16]'])
    expect(result.reference.anonymous).toBe(1)
    expect(result.relations?.some((relation) => relation.kind === 'shared')).toBe(false)
  })

  it('reports repeated names without guessing and declines crossing or incomplete trees', () => {
    const result = regionResonance('a{ x{ p } x{ q } }', 'b{ x{ p } }')
    const ambiguous = result.relations?.find((item) => item.kind === 'ambiguous')
    expect(ambiguous).toMatchObject({ identifier: 'x' })
    expect(ambiguous && resonanceClicks(ambiguous)).toEqual([])
    expect(regionResonance('x{', 'x{ y }').relations).toBeNull()
    expect(regionResonance('{_a x {_b y }_a }_b', 'x{ y }').reference.crossings).toBe(1)
    expect(regionResonance('{_a x {_b y }_a }_b', 'x{ y }').relations).toBeNull()
  })

  it('reuses a prepared reference without changing its cues or relations', () => {
    const source = 'a{ task{ thing } }'
    const reference = readResonanceRegion(source)
    for (const candidate of ['a{ task{ done } }', 'a{ task(done) }']) {
      const comparison = compareResonanceRegions(reference, readResonanceRegion(candidate))
      expect(comparison.reference).toBe(reference)
      expect(comparison).toEqual(regionResonance(source, candidate))
    }
  })
})
