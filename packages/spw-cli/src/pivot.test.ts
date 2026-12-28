import { afterEach, describe, expect, it, vi } from 'vitest'
import { runSpwPivotCli } from './pivot'

const json = async (...args: string[]) => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  await runSpwPivotCli([...args, '--json'])
  return JSON.parse(String(log.mock.calls[0]?.[0])).data
}

describe('spw pivot', () => {
  afterEach(() => vi.restoreAllMocks())

  it('lists the fragments, the open bond and the pivots of =foo@(<bar>), with how each reader reads them back', async () => {
    const data = await json('=foo@(<bar>)')
    expect(data.fragments.map((f: { name: string }) => f.name)).toEqual(['foo', 'bar'])
    expect(data.bonds[0].attaches).toEqual(['after_left', 'before_right'])
    expect(data.pivots.find((p: { kind: string }) => p.kind === 'side').line).toBe('foo=@(<bar>)')
    expect(data.counts.side).toEqual({ total: 1, line: 1, parser: 1, spoken: 1 })
  })

  it('turns marks along a given order, as a run of marks or comma-separated', async () => {
    const run = await json('~foo', '--order', '~#^')
    const comma = await json('~foo', '--order', '~, #, ^')
    const marks = (d: { pivots: Array<{ kind: string; line: string }> }) => d.pivots.filter((p) => p.kind === 'mark').map((p) => p.line).sort()
    expect(marks(run)).toEqual(['#foo', '^foo'])
    expect(marks(comma)).toEqual(marks(run))
  })

  it('exposes peer-preserving shell reversals and groups on paired_turn without losing the right peer', async () => {
    const line = '<({[a]})>,{[(<&>)]}'
    const data = await json(line)
    expect(data.groups.whole).toBe(true)
    expect(data.groups.joins).toEqual([{ mark: ',', start: 9, end: 10 }])
    expect(data.groups.items.map((g: { start: number; end: number }) => [g.start, g.end])).toEqual([[0, 9], [10, 19]])
    expect(data.shells).toHaveLength(2)
    expect(data.shells[0].delimiters).toEqual(['<>', '()', '{}', '[]'])
    expect(data.shells[1].delimiters).toEqual(['{}', '[]', '()', '<>'])
    expect(data.shellReversals[0].after).toBe('[{(<a>)}],{[(<&>)]}')
    expect(data.shellReversals[0].after.slice(9)).toBe(',{[(<&>)]}')
    // Second reversal recovers the exact original source.
    const back = await json(data.shellReversals[0].after)
    expect(back.shellReversals[0].after).toBe(line)
  })

  it('consumes all three dot-joined groups of chamber_crawl with zero unread suffix', async () => {
    const crawl = '{ #>seal ~ ^tray }.{ ~loom ~> .field & ^vessel }.{ @reticle & *rack & !cabinet }<field>'
    const data = await json(crawl)
    expect(data.groups.whole).toBe(true)
    expect(data.groups.rest).toBe('')
    expect(data.groups.joins).toEqual([
      { mark: '.', start: 18, end: 19 },
      { mark: '.', start: 48, end: 49 },
    ])
    expect(data.groups.items).toHaveLength(3)
  })
})
