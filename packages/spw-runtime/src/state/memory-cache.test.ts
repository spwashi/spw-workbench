import { describe, expect, it } from 'vitest'
import { BeatCache, cacheKey } from './memory-cache'
import {
  estimateCellCost,
  isProtectedKey,
  planEviction,
  reportMemoryPressure,
} from './memory-policy'
import type { RegisterEntry, RegisterId } from './types'
import { $register } from '@spwashi/spw-seed'

describe('BeatCache', () => {
  it('hits, misses, and promotes on repeated access', () => {
    const cache = new BeatCache<string>({ defaultTier: 'warm' })
    cache.set('k', 'v')
    expect(cache.get('k')).toBe('v')
    expect(cache.get('missing')).toBeUndefined()
    cache.get('k')
    cache.get('k')
    const stats = cache.stats()
    expect(stats.hits).toBeGreaterThanOrEqual(3)
    expect(stats.misses).toBe(1)
    // After 3 hits, promote warm → hot
    expect(cache.stats().byTier.hot).toBeGreaterThanOrEqual(1)
  })

  it('expires cold entries after ttl beats without access', () => {
    const cache = new BeatCache<number>({ ttl: { cold: 2, warm: 10, hot: 10 } })
    cache.set('x', 1, 'cold')
    cache.tick(1)
    expect(cache.get('x')).toBe(1)
    // lastAccess refreshed; tick past cold ttl without access
    cache.tick(3)
    expect(cache.get('x')).toBeUndefined()
    expect(cache.stats().expired).toBeGreaterThan(0)
  })

  it('invalidates by file hash prefix', () => {
    const cache = new BeatCache()
    const k1 = cacheKey({ fileHash: 'abc', selectorId: 'pathRefs' })
    const k2 = cacheKey({ fileHash: 'abc', selectorId: 'refs' })
    const k3 = cacheKey({ fileHash: 'zzz', selectorId: 'pathRefs' })
    cache.set(k1, 1)
    cache.set(k2, 2)
    cache.set(k3, 3)
    expect(cache.invalidateFileHash('abc')).toBe(2)
    expect(cache.get(k3)).toBe(3)
    expect(cache.get(k1)).toBeUndefined()
  })

  it('evicts overflow preferring cold entries', () => {
    const cache = new BeatCache<number>({ maxEntries: 3 })
    cache.set('a', 1, 'hot')
    cache.set('b', 2, 'warm')
    cache.set('c', 3, 'cold')
    cache.set('d', 4, 'cold')
    expect(cache.size()).toBe(3)
    expect(cache.stats().evicted).toBeGreaterThan(0)
  })

  it('checks membership via has() without mutating hits, misses, or tier promotion', () => {
    const cache = new BeatCache<number | undefined>({ defaultTier: 'cold' })
    cache.set('undef', undefined, 'cold')
    for (let i = 0; i < 5; i++) {
      expect(cache.has('undef')).toBe(true)
      expect(cache.has('absent')).toBe(false)
    }
    const stats = cache.stats()
    expect(stats.hits).toBe(0)
    expect(stats.misses).toBe(0)
    expect(stats.byTier.cold).toBe(1)
    expect(stats.byTier.hot).toBe(0)
  })
})

describe('memory-policy', () => {
  function entry(partial: Partial<RegisterEntry['meta']> & { value?: RegisterEntry['value'] }): RegisterEntry {
    return {
      key: $register`x`,
      value: partial.value ?? 'v',
      meta: {
        key: $register`x`,
        descriptor: { name: 'x', accessMode: 'resolved', containerAffinity: 'value' },
        writes: 1,
        lastUsedAt: new Date(0).toISOString(),
        immutable: false,
        provenance: ['t'],
        lenses: [],
        valence: [],
        liminality: 'local',
        frequency: 0,
        coupling: 0,
        measureDepth: 0,
        ...partial,
      },
    }
  }

  it('protects default and history keys', () => {
    expect(isProtectedKey($register`"`, $register`a`)).toBe(true)
    expect(isProtectedKey($register`0`, $register`a`)).toBe(true)
    expect(isProtectedKey($register`scratch`, $register`a`)).toBe(false)
  })

  it('plans facet eviction before cell drop', () => {
    const map = new Map<RegisterId, RegisterEntry>()
    const key = $register`phased`
    map.set(
      key,
      entry({
        key,
        phases: {
          current: 'semantic',
          evictable: true,
          facets: [
            { phase: 'lex', enrichedAt: 't', memoryWeight: 0.2 },
            { phase: 'parse', enrichedAt: 't', memoryWeight: 0.4 },
            { phase: 'semantic', enrichedAt: 't', memoryWeight: 0.6 },
          ],
        },
      }),
    )
    map.set($register`dropme`, entry({ key: $register`dropme`, value: 'x'.repeat(20) }))

    const plan = planEviction(map, { maxCost: 1, preferFacetEviction: true }, $register`"`)
    expect(plan.facetEvictions.some(f => f.key === key)).toBe(true)
  })

  it('keeps the highest-phase facet even if a shallower facet was recorded later', () => {
    const map = new Map<RegisterId, RegisterEntry>()
    const key = $register`outoforder`
    map.set(
      key,
      entry({
        key,
        phases: {
          current: 'semantic',
          evictable: true,
          facets: [
            { phase: 'semantic', enrichedAt: 't1', memoryWeight: 0.6 },
            { phase: 'lex', enrichedAt: 't2', memoryWeight: 0.2 },
            { phase: 'parse', enrichedAt: 't3', memoryWeight: 0.4 },
          ],
        },
      }),
    )

    const plan = planEviction(map, { maxCost: 1, preferFacetEviction: true }, $register`"`)
    expect(plan.facetEvictions).toEqual([
      { key, removedPhases: ['lex', 'parse'], keptPhase: 'semantic' },
    ])
  })

  it('excludes protected registers from maxCells in planEviction (matching reportMemoryPressure)', () => {
    const map = new Map<RegisterId, RegisterEntry>()
    map.set($register`"`, entry({ key: $register`"` }))
    map.set($register`0`, entry({ key: $register`0` }))
    map.set($register`a`, entry({ key: $register`a` }))
    map.set($register`b`, entry({ key: $register`b` }))

    // 2 protected + 2 unprotected: maxCells: 2 is NOT over budget.
    const budget = { maxCost: 1000, maxCells: 2 }
    expect(reportMemoryPressure(map, budget, $register`"`).overBudget).toBe(false)
    // Single-pass iterable produces identical pressure and overBudget calculation.
    const singlePass = (function* () {
      for (const pair of map.entries()) yield pair
    })()
    expect(reportMemoryPressure(singlePass, budget, $register`"`).overBudget).toBe(false)
    const plan = planEviction(map, budget, $register`"`)
    expect(plan.cellEvictions).toEqual([])
  })

  it('strips facets from colder cells before hotter/coupled cells under partial pressure', () => {
    const now = Date.now()
    const map = new Map<RegisterId, RegisterEntry>()
    const hot = $register`hot`
    const cold = $register`cold`
    const phased = {
      current: 'semantic' as const,
      evictable: true,
      facets: [
        { phase: 'lex' as const, enrichedAt: 't1', memoryWeight: 0.2 },
        { phase: 'parse' as const, enrichedAt: 't2', memoryWeight: 0.4 },
        { phase: 'semantic' as const, enrichedAt: 't3', memoryWeight: 0.6 },
      ],
    }
    // Insert hot first so Map insertion order would pick hot unless sorted by eviction score.
    map.set(hot, entry({ key: hot, lastUsedAt: new Date(now).toISOString(), coupling: 0.9, liminality: 'visible', phases: phased }))
    map.set(cold, entry({ key: cold, lastUsedAt: new Date(now - 3600_000).toISOString(), coupling: 0, liminality: 'local', phases: phased }))

    const totalCost = estimateCellCost(map.get(hot)!) + estimateCellCost(map.get(cold)!)
    const plan = planEviction(map, { maxCost: totalCost - 1, preferFacetEviction: true }, $register`"`, now)
    expect(plan.facetEvictions).toHaveLength(1)
    expect(plan.facetEvictions[0]!.key).toBe(cold)
  })

  it('reports pressure ratio', () => {
    const map = new Map<RegisterId, RegisterEntry>()
    map.set($register`a`, entry({ key: $register`a` }))
    const report = reportMemoryPressure(map, { maxCost: 1000 }, $register`"`)
    expect(report.cells).toBe(1)
    expect(report.estimatedCost).toBeGreaterThan(0)
    expect(report.overBudget).toBe(false)
    expect(estimateCellCost(map.get($register`a`)!)).toBeGreaterThan(0)
  })
})
