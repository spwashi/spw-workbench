/**
 * The body reading written back: Spw that reads to the same value, so a part's
 * reading can travel as Spw (an intermediate form a host keeps, diffs or reads
 * again) as well as JSON.
 */
import { describe, expect, it } from 'vitest'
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

  it('names the folds that do not come back: null is written _, an empty record reads as a list', () => {
    expect(writePartValue(null)).toBe('_')
    expect(read('_')).toEqual({ '~': '_' })
    expect(writePartValue({})).toBe('.{ }')
    expect(read('.{ }')).toEqual([])
  })
})
