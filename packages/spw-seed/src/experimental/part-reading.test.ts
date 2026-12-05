/**
 * The body reading written back: Spw that reads to the same value, so a part's
 * reading can travel as Spw (an intermediate form a host keeps, diffs or reads
 * again) as well as JSON.
 */
import { describe, expect, it } from 'vitest'
import { parse } from '../parser'
import { formatPartCard } from './part-card'
import { compileParts, partTable } from './partial-compile'
import { writePartValue } from './part-reading'

const read = (written: string) => compileParts(`x: ${written}`, 'x.}')[0]!.value

describe('writePartValue', () => {
  it('writes a body reading as Spw that reads back to the same value', () => {
    const surface = [
      '^["hosts"]{',
      ' ~#claim: "one table"',
      ' spw_quest: .{ mark: `?`, sense: "reading" }',
      ' list: [ "a", "b" ]',
      ' n: 3',
      ' door{ =open[x] @y }',
      ' door{ k: 1 }',
      ' ^lamp{ on: true }',
      ' "scripts/": 0.5',
      '}',
    ].join('\n')
    for (const part of partTable(surface).parts) {
      const value = compileParts(surface, `${part.key}.}`)[0]!.value!
      expect(read(writePartValue(value)), part.key).toEqual(value)
    }
  })

  it('keeps an unread form as its own source, and items beside fields as items', () => {
    expect(writePartValue({ k: 1, _: [{ '~': '^lamp{ on: true }' }, 'bare'] })).toBe('.{ k: 1 ^lamp{ on: true } "bare" }')
    expect(writePartValue({ door: 1, 'door[2]': 2 })).toBe('.{ door: 1 door: 2 }')
  })

  it('preserves literal indexed keys while collapsing duplicate suffixes', () => {
    expect(writePartValue({ 'chapter[1]': 10 })).toBe('.{ "chapter[1]": 10 }')
    expect(read(writePartValue({ 'chapter[1]': 10 }))).toEqual({ 'chapter[1]': 10 })
    expect(writePartValue({ 'chapter[1]': 10, 'chapter[1][2]': 20 })).toBe('.{ "chapter[1]": 10 "chapter[1]": 20 }')
    expect(read(writePartValue({ 'chapter[1]': 10, 'chapter[1][2]': 20 }))).toEqual({ 'chapter[1]': 10, 'chapter[1][2]': 20 })
  })

  it('names the folds that do not come back: null is written _, an empty record reads as a list', () => {
    expect(writePartValue(null)).toBe('_')
    expect(read('_')).toEqual({ '~': '_' })
    expect(writePartValue({})).toBe('.{ }')
    expect(read('.{ }')).toEqual([])
  })
})

describe('formatPartCard', () => {
  it('renders valid Spw cards for empty refs, quoted targets, and backtick heads', () => {
    const surface = 'door{ see: ~"#scripts/" }\n"scripts/"{ k: 1 }\nquiet{ k: 2 }'
    const [doorRefs] = compileParts(surface, 'door.>')
    const [quietRefs] = compileParts(surface, 'quiet.>')
    const doorCard = formatPartCard(doorRefs!)
    const quietCard = formatPartCard(quietRefs!)
    expect(parse(doorCard).errors).toEqual([])
    expect(parse(quietCard).errors).toEqual([])
    expect(quietCard).toContain('~#refs: #[]')
    // Non-identifier target key stays safely quoted rather than emitting invalid @"scripts/".
    expect(doorCard).toContain('~"#scripts/" "\\"scripts/\\""')
  })
})
