/**
 * A bracket left open inside another. The close that ends the outer bracket
 * ends the inner one too, so `{ a(one, b }` reads as `{ a(one, b) }` with the
 * `)` owed just before the `}`. Until 2026-12-21 the body closed over words
 * nobody had read: the tree held an empty `{ }` and the parse called itself
 * complete.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parse, parseExpression, type ParseOutput } from '../parser'
import { walkAST } from '../instrumentation/audit'
import type { IdentifierNode, ParseEvent, SeedNode, Token } from '../types'

/** A tree without its spans and gaps, so a hole read compares with the closed source. */
const shape = (node: unknown): unknown =>
  Array.isArray(node)
    ? node.map(shape)
    : node && typeof node === 'object'
      ? Object.fromEntries(Object.entries(node)
          .filter(([key]) => !['span', 'leftGap', 'rightGap', 'raw'].includes(key))
          .map(([key, value]) => [key, shape(value)]))
      : node

const codes = (events: ParseEvent[]) => events.map(event => (event.data as { code?: string }).code)
const messages = (events: ParseEvent[]) => events.map(event => (event.data as { message: string }).message)

/** Every name the tree holds, so a word nobody read shows as missing. */
function words(ast: SeedNode): string {
  const found = new Set<string>()
  walkAST(ast, (node) => {
    if (node.type === 'Identifier') found.add((node as IdentifierNode).token.value)
  })
  return [...found].sort().join(' ')
}

/** Source with one close missing, and the same source with that close where it is owed. */
const PAIRS: [open: string, closed: string, bracket: string, close: string][] = [
  ['{ a(one, b }', '{ a(one, b )}', '(', ')'],
  ['{ a[one, b }', '{ a[one, b ]}', '[', ']'],
  ['( a[b )', '( a[b ])', '[', ']'],
  ['( a{b )', '( a{b })', '{', '}'],
  ['[ a{b ]', '[ a{b }]', '{', '}'],
  ['[ a(b ]', '[ a(b )]', '(', ')'],
  ['<a[b>', '<a[b]>', '[', ']'],
  ['<a{b>', '<a{b}>', '{', '}'],
  ['<< a(b >>', '<< a(b )>>', '(', ')'],
  ['((a[b ))', '((a[b ]))', '[', ']'],
  ['{ k: v(one }', '{ k: v(one )}', '(', ')'],
  ['{ x -> y[one }', '{ x -> y[one ]}', '[', ']'],
  ['{ boon maya@cut[one }', '{ boon maya@cut[one ]}', '[', ']'],
  ['{ ~<a[b> }', '{ ~<a[b]> }', '[', ']'],
  ['?(a[b){ c }', '?(a[b]){ c }', '[', ']'],
  ['{ ?(a }', '{ ?(a )}', '(', ')'],
  ['{\n  a\n  b(one\n}', '{\n  a\n  b(one\n)}', '(', ')'],
  ['{\n  a\n  b[one\n}', '{\n  a\n  b[one\n]}', '[', ']'],
]

describe('a bracket left open inside another reads as a hole', () => {
  it.each(PAIRS)('%j keeps its words and says what is owed', (open, closed, bracket, close) => {
    const read = parse(open)
    expect(read.success).toBe(true)
    expect(read.errors).toEqual([])
    expect(read.completeness).toMatchObject({ complete: false, proseFallback: false })
    expect(read.completeness.holes).toMatchObject([{ open: { value: bracket }, close }])
    expect(codes(read.warnings)).toEqual(['open-hole'])
    expect(shape(read.ast!.expression)).toEqual(shape(parse(closed).ast!.expression))
  })

  it('says where the close is owed and what met it', () => {
    const { completeness, warnings } = parse('{ a(one, b }')
    expect(completeness.holes).toEqual([
      {
        open: { value: '(', position: { offset: 3, line: 1, column: 4 } },
        close: ')',
        at: { offset: 11, line: 1, column: 12 },
        met: '}',
        head: 'a',
        body: 'one, b',
        inside: { start: { offset: 4, line: 1, column: 5 }, end: { offset: 11, line: 1, column: 12 } },
        depth: 1,
      },
    ])
    expect(completeness.stop).toMatchObject({ found: 'CONTAINER_CLOSE', value: '}', unclosed: { value: '(', position: { line: 1, column: 4 } } })
    expect(warnings[0]!.position).toMatchObject({ line: 1, column: 4 })
    expect(messages(warnings)[0]).toBe('Structured parse met "}" on line 1, column 12 with a( from line 1, column 4 still open; read as a hole owed ")".')
  })

  it('reads the surface around the broken line', () => {
    const { completeness, ast } = parse('^["one"]{ x(1 }\n^["two"]{ y: 2 }\n')
    expect(completeness.holes).toMatchObject([{ head: 'x', at: { line: 1, column: 15 } }])
    expect(shape(ast!.expression)).toEqual(shape(parse('^["one"]{ x(1 )}\n^["two"]{ y: 2 }\n').ast!.expression))
  })

  it('reports each place on its own, in the order they stand', () => {
    const { completeness, warnings } = parse('{ a(b }\n{ c[d }\n{ e(f')
    expect(completeness.holes).toMatchObject([
      { head: 'a', close: ')', at: { line: 1 }, depth: 1 },
      { head: 'c', close: ']', at: { line: 2 }, depth: 1 },
      { head: null, close: '}', at: { line: 3 }, depth: 0 },
      { head: 'e', close: ')', at: { line: 3 }, depth: 1 },
    ])
    expect(codes(warnings)).toEqual(['open-hole', 'open-hole', 'open-hole'])
    expect(warnings.map(warning => warning.position.line)).toEqual([1, 2, 3])
    expect(messages(warnings)[2]).toContain('reached the end of the surface with e( from line 3, column 4 still open (2 brackets open)')
  })

  it('closes several brackets at one place, innermost first', () => {
    const { completeness, warnings, ast } = parse('{ a(b[c }')
    expect(completeness.holes).toMatchObject([{ head: 'a', depth: 1 }, { head: 'b', depth: 2 }])
    expect(messages(warnings)[0]).toContain('owed "])"')
    expect(shape(ast!.expression)).toEqual(shape(parse('{ a(b[c ])}').ast!.expression))
  })

  it('reads the same hole through parseExpression, and still calls the expression unfinished', () => {
    const output = parseExpression('{ a(one, b }')
    expect(output.success).toBe(false)
    expect(output.error).toMatchObject({ expected: [')'], found: 'CONTAINER_CLOSE', recoverable: true })
    expect(output.completeness.holes).toMatchObject([{ head: 'a', body: 'one, b' }])
    expect(shape(output.ast)).toEqual(shape(parseExpression('{ a(one, b )}').ast))
  })
})

describe('what cannot be repaired still keeps its words', () => {
  it.each(['{ a(b } c)', '{ a ) b }', '{ me@[you } ]'])('%j degrades to prose with a warning, and loses nothing', source => {
    const { completeness, warnings, ast } = parse(source)
    expect(completeness).toMatchObject({ complete: false, proseFallback: true })
    expect(codes(warnings)).toContain('prose-degradation')
    const said = JSON.stringify(ast)
    for (const word of source.match(/[a-z]+/g)!) expect(said).toContain(word)
  })

  it.each(['{ a(b) }', '{ a[b] c(d) }', '<a[b]>', '{ # a note (that runs on\n  # to here)\n  x: 1 }'])('%j has no holes', source => {
    const read = parse(source)
    expect(read.completeness.holes).toBeUndefined()
    expect(codes(read.warnings)).not.toContain('open-hole')
  })
})

/** Every way to nest the bracket pairs to a depth, so the law is tried on all of them rather than a sample. */
function nests(depth: number): string[] {
  if (depth === 0) return ['x, y']
  return nests(depth - 1).flatMap(line => ['[]', '{}', '()', '<>'].flatMap(([open, close]) => [`a${open}${line}${close}`, `b, a${open}${line}${close} c`]))
}

describe('taking out one close is always noticed', () => {
  const lines = [...nests(1), ...nests(2)].map(line => `{ ${line} }`)

  it(`holds for every close in ${lines.length} nested lines, and no word is lost`, () => {
    const quiet: string[] = []
    const lost: string[] = []
    for (const line of lines) {
      const whole = parse(line)
      expect(whole.completeness.complete, line).toBe(true)
      for (let at = 0; at < line.length; at++) {
        if (!']})>'.includes(line[at]!)) continue
        const cut = line.slice(0, at) + line.slice(at + 1)
        const read = parse(cut)
        if (read.completeness.complete || !read.warnings.length) quiet.push(cut)
        if (words(read.ast!) !== words(whole.ast!)) lost.push(cut)
      }
    }
    expect(quiet).toEqual([])
    expect(lost).toEqual([])
  }, 30_000)

  /** Closes of the brackets the tree holds. One inside a line of text is only a character, and nothing is owed for it. */
  function closesInTree({ ast, tokens }: ParseOutput): Token[] {
    const held = new Set<number>()
    walkAST(ast!, (node) => {
      if (/^(Frame|Body|Scope|Capsule|Stream|NRange)$/.test(node.type)) held.add(node.span.start.offset)
    })
    const open: Token[] = []
    return tokens.filter((token) => {
      if (token.type.endsWith('_OPEN')) open.push(token)
      // The `>>` that starts a log entry closes nothing.
      if (!token.type.endsWith('_CLOSE') || open.at(-1)?.type !== token.type.replace('CLOSE', 'OPEN')) return false
      return held.has(open.pop()!.span.start.offset)
    })
  }

  it('holds on this repository’s own surfaces', () => {
    const files = execFileSync('git', ['ls-files', '*.spw'], { encoding: 'utf8' }).split('\n').filter(Boolean)
    const quiet: string[] = []
    let tried = 0
    for (let index = 0; index < files.length && tried < 100; index += 4) {
      const source = readFileSync(files[index]!, 'utf8')
      if (source.length > 4000) continue
      const whole = parse(source)
      if (!whole.completeness.complete || whole.warnings.length) continue
      const closes = closesInTree(whole)
      if (!closes.length) continue
      const { span } = closes[(index * 7) % closes.length]!
      const cut = parse(source.slice(0, span.start.offset) + source.slice(span.end.offset))
      tried++
      if (cut.completeness.complete || !cut.warnings.length) quiet.push(`${files[index]}:${span.start.line}`)
    }
    expect(tried).toBeGreaterThan(80)
    expect(quiet).toEqual([])
  }, 30_000)
})
