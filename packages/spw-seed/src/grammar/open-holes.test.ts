/**
 * A bracket left open at the end of a surface reads as a hole: the structure
 * before it stands, the reader supplies the owed close, and the receipt says
 * where the close is owed. In `spwashi[29`, `]` is implied and `29` fills the
 * frame `spwashi` opened.
 */
import { describe, expect, it } from 'vitest'
import { parse, parseExpression } from '../parser'
import type { ASTNode, ParseEvent } from '../types'
import { lex } from '../lexer/lex'
import { createTokenStream, readStop } from '../combinators'
import { readOpenHoles } from './open-holes'

/** A tree without its spans, so a hole read compares with the closed source. */
const shape = (node: unknown): unknown =>
  Array.isArray(node)
    ? node.map(shape)
    : node && typeof node === 'object'
      ? Object.fromEntries(Object.entries(node).filter(([key]) => key !== 'span' && key !== 'rightGap').map(([key, value]) => [key, shape(value)]))
      : node

const codes = (events: ParseEvent[]) => events.map(event => (event.data as { code?: string }).code)

/** The node a host would enter for a hole: the one whose span starts at the open. */
function nodeAt(root: ASTNode, offset: number): ASTNode | undefined {
  let found: ASTNode | undefined
  const visit = (value: unknown): void => {
    if (found || !value || typeof value !== 'object') return
    if (Array.isArray(value)) return value.forEach(visit)
    const node = value as Partial<ASTNode>
    if (typeof node.type === 'string' && node.span?.start.offset === offset && node.type !== 'Expression' && node.type !== 'Sequence') {
      found = node as ASTNode
      return
    }
    Object.values(value).forEach(visit)
  }
  visit(root)
  return found
}

describe('an open bracket at the end reads as a hole', () => {
  it('reads spwashi[29 as the frame spwashi[29] with its close owed', () => {
    const open = parse('spwashi[29')
    expect(open.success).toBe(true)
    expect(open.completeness).toMatchObject({ complete: false, proseFallback: false })
    expect(open.completeness.holes).toEqual([
      {
        open: { value: '[', position: { offset: 7, line: 1, column: 8 } },
        close: ']',
        at: { offset: 10, line: 1, column: 11 },
        head: 'spwashi',
        body: '29',
        inside: { start: { offset: 8, line: 1, column: 9 }, end: { offset: 10, line: 1, column: 11 } },
        depth: 0,
      },
    ])
    expect(shape(open.ast!.expression)).toEqual(shape(parse('spwashi[29]').ast!.expression))
  })

  it('reads an empty hole when nothing stands inside yet', () => {
    const { completeness, ast } = parse('spwashi[')
    expect(completeness.holes).toMatchObject([{ head: 'spwashi', body: '', close: ']' }])
    expect(nodeAt(ast!, 7)).toMatchObject({ type: 'Frame', content: [] })
  })

  it('points at the node a host can enter', () => {
    const { completeness, ast } = parse('spwashi[29')
    const frame = nodeAt(ast!, completeness.holes![0]!.open.position.offset)
    expect(frame).toMatchObject({ type: 'Frame', span: { start: { offset: 7 }, end: { offset: 10 } } })
  })

  it('reports nested holes outermost first, each with its head and what it holds', () => {
    const { completeness, warnings } = parse('a{b.c[1')
    expect(completeness.holes).toMatchObject([
      { open: { value: '{' }, close: '}', head: 'a', body: 'b.c[1', depth: 0 },
      { open: { value: '[' }, close: ']', head: 'b.c', body: '1', depth: 1 },
    ])
    const warning = warnings.find(w => (w.data as { code?: string }).code === 'open-hole')!
    expect(warning.position).toMatchObject({ line: 1, column: 6 })
    expect((warning.data as { message: string }).message).toContain('b.c[ from line 1, column 6 still open (2 brackets open)')
    expect((warning.data as { message: string }).message).toContain('owed "]}"')
  })

  it('keeps an operator in the head and the spacing in the body', () => {
    expect(parse('^door{ x: [1, 2').completeness.holes).toMatchObject([
      { head: '^door', body: 'x: [1, 2' },
      { head: null, body: '1, 2' },
    ])
  })

  it('takes a head across a space on its line, not across a line break', () => {
    expect(parse('note {\n  spwashi[29').completeness.holes).toMatchObject([
      { head: 'note', body: 'spwashi[29' },
      { head: 'spwashi', body: '29' },
    ])
    expect(parse('a\n[1').completeness.holes).toMatchObject([{ head: null }])
  })

  it('warns once, as a hole and not as prose', () => {
    expect(codes(parse('spwashi[29').warnings)).toEqual(['open-hole'])
  })
})

describe('parseExpression reads the same hole', () => {
  it('returns the tree and the hole, and stays unsuccessful because the expression is not whole', () => {
    const output = parseExpression('spwashi[29')
    expect(output.success).toBe(false)
    expect(output.ast!.type).toBe('Expression')
    expect(shape(output.ast)).toEqual(shape(parseExpression('spwashi[29]').ast))
    expect(output.error).toMatchObject({ expected: [']'], found: 'EOF', recoverable: true })
    expect(output.completeness).toMatchObject({ complete: false, proseFallback: false, holes: [{ head: 'spwashi', body: '29' }] })
    expect(codes(output.warnings)).toEqual(['open-hole'])
  })
})

describe('what is not an open bracket at the end reads as before', () => {
  it.each(['spwashi[29]', 'a{b}', '^door{ x: [1, 2] }', ''])('%j has no holes', source => {
    const output = parse(source)
    expect(output.completeness.holes).toBeUndefined()
    expect(codes(output.warnings)).not.toContain('open-hole')
  })

  it.each(['a } b', 'a ] b', 'ordinary prose line.\n& ]stray'])('%j still degrades to prose', source => {
    const output = parse(source)
    expect(output.completeness).toMatchObject({ proseFallback: true })
    expect(output.completeness.holes).toBeUndefined()
    expect(codes(output.warnings)).toEqual(['prose-degradation'])
  })

  it('reads no hole when supplying the close still does not read, and leaves the stream as it was', () => {
    // `a{ -> }` does not read as structure, so `a{ ->` gains nothing from its close.
    const tokens = lex('a{ ->').tokens.filter(token => token.type !== 'WHITESPACE')
    const stream = createTokenStream(tokens)
    const stop = { ...readStop(stream, tokens.at(-1)!), unclosed: { position: tokens[1]!.span.start, value: '{' } }
    expect(readOpenHoles(stream, stop, 0, 0)).toBeUndefined()
    expect(stream.position).toBe(0)
    expect(stream.holes).toBeUndefined()
    expect(parse('a{ -> }').completeness.proseFallback).toBe(true)
  })

  it('reads no hole without a bracket owed at the end', () => {
    const tokens = lex('a{b}').tokens.filter(token => token.type !== 'WHITESPACE')
    const stream = createTokenStream(tokens)
    expect(readOpenHoles(stream, readStop(stream, tokens.at(-1)!), 0, 0)).toBeUndefined()
  })

  it('leaves a trailing-token error in parseExpression as it was', () => {
    const output = parseExpression('a b ]')
    expect(output.completeness.holes).toBeUndefined()
    expect(codes(output.warnings)).not.toContain('open-hole')
  })
})
