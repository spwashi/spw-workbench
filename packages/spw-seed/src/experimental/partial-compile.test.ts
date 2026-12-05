/**
 * Partial compilation held to its laws: a selector writes back as it reads, each
 * phase discloses exactly one more layer than the one before, a key names one
 * part, and what the semantic reading cannot read it keeps as source.
 */
import { describe, expect, it } from 'vitest'
import { PART_PHASES, compileParts, parsePartSelector, partSelector, partTable } from './partial-compile'

const SURFACE = [
  '^["hosts"]{',
  ' ~#claim: "one table"',
  ' spw_quest: .{ mark: `?`, sense: "reading" }',
  ' list: [ "a", "b" ]',
  ' n: 3',
  ' door{ =open[x] @y }',
  ' door{ k: 1 }',
  ' ^lamp{ on: true }',
  '}',
].join('\n')

describe('part selectors', () => {
  it('reads foo, foo{ and foo.} as the lex, parse and semantic phases, and writes each back as written', () => {
    expect(['foo', 'foo{', 'foo.}'].map((s) => parsePartSelector(s)?.phase)).toEqual([...PART_PHASES])
    for (const text of ['foo', 'a.b.c{', 'chapter[16].}', 'hosts.~#claim.}', '"heard about"{']) {
      expect(parsePartSelector(text)?.text, text).toBe(text)
    }
    expect(partSelector('hosts.door', 'parse')).toBe('hosts.door{')
  })

  it('refuses what is none of the three', () => {
    for (const text of ['', '{', '.}', 'foo.{', 'foo..}', 'a b', 'a.', '.a', 'foo}', '"open']) {
      expect(parsePartSelector(text), JSON.stringify(text)).toBeNull()
    }
  })
})

describe('partial compilation', () => {
  it('keys every container and field by the names that hold it, the second of a key as key[2]', () => {
    expect(partTable(SURFACE).parts.map((p) => `${p.key} ${p.kind}`)).toEqual([
      'hosts body',
      'hosts.~#claim field',
      'hosts.spw_quest body',
      'hosts.spw_quest.mark field',
      'hosts.spw_quest.sense field',
      'hosts.list frame',
      'hosts.n field',
      'hosts.door body',
      'hosts.door.open frame',
      'hosts.door[2] body',
      'hosts.door[2].k field',
      'hosts.lamp body',
      'hosts.lamp.on field',
    ])
  })

  it('discloses one more layer at each phase: found, opened, read whole', () => {
    const [lex] = compileParts(SURFACE, 'spw_quest')
    const [opened] = compileParts(SURFACE, 'spw_quest{')
    const [whole] = compileParts(SURFACE, 'spw_quest.}')
    expect(lex).toMatchObject({ key: 'hosts.spw_quest', phase: 'lex', status: 'partial', line: 3, selector: 'hosts.spw_quest' })
    expect(lex!.parts).toBeUndefined()
    expect(opened!.parts?.map((p) => p.key)).toEqual(['hosts.spw_quest.mark', 'hosts.spw_quest.sense'])
    expect(opened!.value).toBeUndefined()
    expect(whole).toMatchObject({ phase: 'semantic', status: 'complete', value: { mark: '?', sense: 'reading' } })
    expect(whole!.hash).toMatch(/^[0-9a-f]{16}$/)
    // Each phase keeps what the one before it found.
    expect({ ...opened, phase: 'lex', status: 'partial', selector: lex!.selector, parts: undefined }).toEqual({ ...lex, parts: undefined })
  })

  it('matches every part whose key ends with the path, and only those', () => {
    expect(compileParts(SURFACE, 'door').map((p) => p.key)).toEqual(['hosts.door'])
    expect(compileParts(SURFACE, 'door[2]{').map((p) => p.key)).toEqual(['hosts.door[2]'])
    expect(compileParts(SURFACE, 'hosts.door.open').map((p) => p.key)).toEqual(['hosts.door.open'])
    expect(compileParts(SURFACE, 'on').map((p) => p.key)).toEqual(['hosts.lamp.on'])
    expect(compileParts(SURFACE, 'missing.}')).toEqual([])
    expect(() => compileParts(SURFACE, 'a b')).toThrow(/not foo, foo\{ or foo\.\}/)
  })

  it('reads a part whole into plain data, keeping each form it does not read as source', () => {
    const [hosts] = compileParts(SURFACE, 'hosts.}')
    expect(hosts!.value).toEqual({
      '~#claim': 'one table',
      spw_quest: { mark: '?', sense: 'reading' },
      list: ['a', 'b'],
      n: 3,
      door: [{ '~': '=open[x]' }, { '~': '@y' }],
      'door[2]': { k: 1 },
      _: [{ '~': '^lamp{ on: true }' }],
    })
    // A container headed by an operation is a form to its parent, and its own selector reads its body.
    expect(compileParts(SURFACE, 'lamp.}')[0]!.value).toEqual({ on: true })
    expect(JSON.parse(JSON.stringify(hosts!.value))).toEqual(hosts!.value)
  })

  it('tells a stale cell by its hash: the same text hashes the same wherever it stands', () => {
    const moved = `// a line above\n${SURFACE}`
    const edited = SURFACE.replace('"reading"', '"listening"')
    const hash = (src: string) => compileParts(src, 'spw_quest.}')[0]!.hash
    expect(hash(moved)).toBe(hash(SURFACE))
    expect(hash(edited)).not.toBe(hash(SURFACE))
  })

  it('costs what it discloses: foo parses nothing, foo{ parses the part alone, once', () => {
    const table = partTable(SURFACE)
    // No door: or lamp: is written, so neither can be a field: found by the scan alone.
    table.compile('door')
    table.compile('hosts.lamp')
    expect(table.parses).toBe(0)
    table.compile('door[2]{')
    expect(table.parses).toBe(1)
    table.compile('door[2].}')
    table.compile('door[2]{')
    expect(table.parses).toBe(1)
    // A field is found by opening the parts that could hold it; the outer part's parse serves the inner ones.
    table.compile('hosts.door[2].k.}')
    expect(table.parses).toBe(1)
    table.compile('mark.}')
    expect(table.parses).toBe(2)
    expect(partTable(SURFACE, { whole: true }).parses).toBe(1)
  })

  it('reads a part from its own text as it reads in place: a brace pair is a compilation unit', () => {
    const selectors = partTable(SURFACE).parts.flatMap((p) => ['', '{', '.}'].map((suffix) => `${p.key}${suffix}`))
    for (const selector of selectors) {
      expect(partTable(SURFACE).compile(selector), selector).toEqual(partTable(SURFACE, { whole: true }).compile(selector))
    }
  })

  it('keys the second of an indexed name with a second index', () => {
    const chapters = 'chapter[1]{ a: 1 }\nchapter[1]{ a: 2 }'
    expect(partTable(chapters).parts.map((p) => p.key)).toEqual(['chapter[1]', 'chapter[1].a', 'chapter[1][2]', 'chapter[1][2].a'])
    expect(compileParts(chapters, 'chapter[1][2].}')[0]!.value).toEqual({ a: 2 })
  })

  it('reads a part under its surface\'s dialect, not the one its own text sniffs as', () => {
    // The whole reads as Spw.b; the part alone, mentioning a profile, would sniff as Spw.l and join its lines.
    const surface = 'probe{\n #:dialect\n ^seed[x @profile:Spw.l]\n a: 1\n}'
    expect(partTable(surface).compile('probe.}')).toEqual(partTable(surface, { whole: true }).compile('probe.}'))
    // A surface its dialect rewrites before parsing is found and keyed, and read as its text.
    const rewritten = '#:dialect Spw.q\nsel{ a\n b }'
    const table = partTable(rewritten, { path: 'query/sel.spw' })
    expect(table.compile('sel.}')[0]?.value).toEqual({ '~': '{ a\n b }' })
    expect(table.parses).toBe(0)
  })

  it('keys a repeated quoted name with an index after its quotes', () => {
    const quoted = '"scripts/"{ a: 1 }\n"scripts/"{ a: 2 }'
    expect(partTable(quoted).parts.filter((p) => p.kind !== 'field').map((p) => p.key)).toEqual(['"scripts/"', '"scripts/"[2]'])
    expect(compileParts(quoted, '"scripts/"[2].}')[0]!.value).toEqual({ a: 2 })
  })

  it('names a facet by its key and finds the part a caret is in', () => {
    const table = partTable(SURFACE)
    expect(table.at(SURFACE.indexOf('mark'))?.key).toBe('hosts.spw_quest.mark')
    expect(table.at(SURFACE.indexOf('@y'))?.key).toBe('hosts.door')
    expect(table.at(0)).toBeNull()
    expect(partTable('facet.{ a: 1 }').parts.map((p) => p.key)).toEqual(['facet', 'facet.a'])
  })
})
