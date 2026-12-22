import { describe, expect, it } from 'vitest'
import { parse } from '@spwashi/spw-seed'
import { runSpw } from '@spwashi/spw-runtime'
import { MARKS } from './act-chain-table'
import { render, report } from './mark-effects'

type Mark = typeof MARKS[number]
type Answer = 'word' | 'held' | 'lifted' | 'seen' | 'emptyView' | 'yes' | 'nothing' | 'card' | 'writtenCard' | 0 | 1

// The nine rules in the longest-night journal, limited to a single word and short arrow chains.
// A hold suspends the writes of the entire preceding line until one layer is released.
function present(answer: Answer) {
  return answer !== 'nothing' && answer !== 0
}

// A view exists even when the value seen through it has magnitude zero.
function measurable(answer: Answer) {
  return present(answer) && answer !== 'emptyView'
}

function predict(chain: Mark[]): Answer {
  let answer: Answer = 'word'
  let full = false
  let written = false
  const stack: { answer: Answer, full: boolean, written: boolean }[] = []
  for (const mark of chain) {
    switch (mark) {
      case '~':
        stack.push({ answer, full, written })
        answer = 'held'
        full = false
        written = false
        break
      case '!': case '*':
        if (answer === 'held') ({ answer, full, written } = stack.pop()!)
        if (mark === '*') {
          full = measurable(answer)
          written = true
        }
        break
      case '=': full = measurable(answer); written = true; break
      case '#': case '.': case '&': break
      case '^': answer = 'lifted'; break
      case '@': answer = measurable(answer) ? 'seen' : 'emptyView'; break
      case '?': answer = present(answer) ? 'yes' : 'nothing'; break
      case '$': answer = answer === 'word' ? 'nothing' : written ? 'writtenCard' : 'card'; break
      case '%':
        // A card reports its own saved writes, even after = stores it in the drawer.
        if (answer === 'writtenCard') answer = 1
        else if (answer === 'word' || answer === 'card') answer = 0
        else answer = full ? 1 : 0
        break
    }
  }
  return answer
}

function observed(value: unknown): Answer {
  if (value == null) return 'nothing'
  if (value === 0 || value === 1) return value
  if (value === true) return 'yes'
  if (value === 'x') return 'word'
  if (typeof value === 'object') {
    if ('deferred' in value) return 'held'
    if ('integrated' in value) return 'lifted'
    if ('observer' in value && 'value' in value) return measurable(observed(value.value)) ? 'seen' : 'emptyView'
    if ('key' in value && 'writes' in value) return value.writes ? 'writtenCard' : 'card'
  }
  throw Error(`Unrecognized answer ${JSON.stringify(value)}`)
}

describe('mark effects', () => {
  it('distinguishes the twelve marks by answers and writes together on a held word', () => {
    const data = report()
    const distinct = (index: number) => new Set(data.marks.map(({ effects }) => {
      const { answer, writes } = effects[index]
      return JSON.stringify([answer, writes])
    })).size
    expect(distinct(0)).toBe(10)
    expect(distinct(1)).toBe(12)
    expect(parse(render(data)).completeness.complete).toBe(true)
  })

  it('keeps open pockets, line-reader differences and runtime omissions separate', () => {
    const trials = report().trials.flatMap(t => t.readings)
    expect(trials.find(r => r.form === '~{keep[blue}')).toMatchObject({
      verdict: 'open', pockets: [{ close: ']', at: { offset: 11 } }], line: { whole: false },
    })
    expect(trials.find(r => r.form === '!(x)')).toMatchObject({
      verdict: 'read', parted: [], effect: { answer: 'null', omitted: ['scope'] },
    })
    expect(trials.find(r => r.form === '!{x}')?.effect).toMatchObject({ answer: '"x"', omitted: [] })
  })

  it('predicts answer kinds and exact measures for one through four marks on x', () => {
    const misses: string[] = []
    function check(prefix: Mark[]) {
      for (const mark of MARKS) {
        const chain = [...prefix, mark]
        const source = ['x', ...chain].join(' -> ')
        const result = runSpw(source)
        if (!result.success) throw Error(source)
        const actual = observed(result.runtime.value)
        const expected = predict(chain)
        if (actual !== expected) {
          misses.push(`${source} predicted ${expected}, got ${actual}`)
        }
        if (chain.length < 4) check(chain)
      }
    }
    check([])
    expect(misses).toEqual([])
  }, 60_000)
})
