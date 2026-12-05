import { describe, expect, it } from 'vitest'
import { addressAt, pairIdentifier, resolvePairName } from './address'
import { containerPathText, describeContainerRelation, readContainers, relateContainers } from './container-relations'
import { scanPairLabels, type BracePair, type PairLabelScan } from './pair-labels'

/** The definition the cached nesting must agree with: the latest-opening pair that strictly contains this one. */
function containingParent(scan: PairLabelScan, pair: BracePair): BracePair | null {
  let parent: BracePair | null = null
  for (const other of scan.pairs) {
    if (other !== pair && other.open.at < pair.open.at && pair.close.at < other.close.at && (!parent || other.open.at > parent.open.at)) parent = other
  }
  return parent
}

describe('pair places', () => {
  it('agree with the containment definition, crossing pairs included', () => {
    for (const source of ['a{ b[ 1 ] { } c( d{ } ) }', '{_a x {_b y }_a }_b', '{ [ } ] { ( ) ( ) }', 'x{ { { } } { } } y[ ]']) {
      const scan = scanPairLabels(source)
      for (const pair of scan.pairs) {
        const parent = containingParent(scan, pair)
        const siblings = scan.pairs.filter((other) => containingParent(scan, other) === parent)
        const { index, of } = resolvePairName(source, scan, pair)
        expect([index, of], `${source} @${pair.open.at}`).toEqual([siblings.indexOf(pair) + 1, siblings.length])
      }
    }
  })

  it('name a container by a bare quoted head as well as a bracketed one', () => {
    const source = '^"relative_region"{ a } ^["heard"]{ b } "key": { c }'
    const scan = scanPairLabels(source)
    expect(scan.pairs.map((pair) => pairIdentifier(source, pair))).toEqual(['relative_region', null, 'heard', 'key'])
    expect(addressAt(source, source.indexOf('c')).text).toBe('key')
  })
})

describe('container relations', () => {
  it('relate named containers by path first, then by a name unique on both sides', () => {
    const before = readContainers('root{ hall{ task{ x } } marker[yes] gone{ } }')
    const after = readContainers('root{ task{ x } marker{ yes } lamp[on] }')
    const relations = relateContainers(before, after)!
    expect(relations.map(describeContainerRelation)).toEqual([
      'shared {root',
      'removed {root › {hall',
      'moved {root › {hall › {task → {root › {task',
      'changed-kind {root › [marker → {root › {marker',
      'removed {root › {gone',
      'added {root › [lamp',
    ])
  })

  it('count unnamed containers, keep repeats ambiguous, and decline a region that is not a whole tree', () => {
    const repeated = relateContainers(readContainers('a{ x{ } x{ } { } }'), readContainers('a{ x{ } }'))!
    expect(repeated.find((relation) => relation.kind === 'ambiguous')).toMatchObject({ identifier: 'x' })
    expect(readContainers('a{ x{ } x{ } { } }').anonymous).toBe(1)
    expect(relateContainers(readContainers('a{'), readContainers('a{ }'))).toBeNull()
    expect(containerPathText(readContainers('a{ b[ c( ) ] }').containers.at(-1)!)).toBe('{a › [b › (c')
  })
})
