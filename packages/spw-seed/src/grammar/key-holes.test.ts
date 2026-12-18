/**
 * A key written with its colon and no value reads as owed its value, the way
 * an open `[` reads as owed its `]`. In `spwashi[29, role:` the frame stands,
 * `]` is owed at the end, and `role` waits for a value; in `<foo:>[~#foo]`
 * the concept stands with its key open.
 */
import { describe, expect, it } from 'vitest'
import { parse } from '../parser'
import type { BindingNode, ParameterNode, SequenceNode } from '../types'

const keyHoles = (source: string) =>
  parse(source).completeness.keyHoles?.map(({ key, kind, at, depth }) => ({ key, kind, at: at.offset, depth }))

describe('a key with no value reads as a hole', () => {
  it('reads role: as a binding owed its value', () => {
    const read = parse('role:')
    expect(read.completeness).toMatchObject({ complete: false, proseFallback: false })
    expect(keyHoles('role:')).toEqual([{ key: 'role', kind: 'binding', at: 5, depth: 0 }])
    const binding = (read.ast!.expression as SequenceNode).expressions[0]!.terms[0] as unknown as BindingNode
    expect(binding).toMatchObject({ type: 'Binding', hole: true, value: { type: 'Expression', terms: [] } })
    expect(binding.value.span).toEqual({ start: { offset: 5, line: 1, column: 6 }, end: { offset: 5, line: 1, column: 6 } })
  })

  it('leaves a written value as it was', () => {
    const read = parse('role: developer')
    expect(read.completeness.complete).toBe(true)
    expect(read.completeness.keyHoles).toBeUndefined()
    const binding = (read.ast!.expression as SequenceNode).expressions[0]!.terms[0] as unknown as BindingNode
    expect(binding.hole).toBeUndefined()
  })

  it('reads a value on the next line as that key’s value, not a hole', () => {
    expect(parse('a:\nb').completeness.keyHoles).toBeUndefined()
  })

  it('reads spwashi[29, role:] as a frame with role owed its value', () => {
    const read = parse('spwashi[29, role:]')
    expect(read.completeness).toMatchObject({ complete: false, proseFallback: false })
    expect(keyHoles('spwashi[29, role:]')).toEqual([{ key: 'role', kind: 'parameter', at: 17, depth: 1 }])
    const frame = (read.ast!.expression as SequenceNode).expressions[0]!.frame!
    const role = frame.content[1] as ParameterNode
    expect(role).toMatchObject({ type: 'Parameter', hole: true, name: { value: 'role' }, value: { terms: [] } })
  })

  it('reads a key hole before a written value in the same frame', () => {
    expect(keyHoles('spwashi[role:, 29]')).toEqual([{ key: 'role', kind: 'parameter', at: 13, depth: 1 }])
    expect(parse('spwashi[role:, 29]').ast!.expression).toMatchObject({
      expressions: [{ frame: { content: [{ hole: true }, { value: { type: 'Literal' } }] } }],
    })
  })

  it('reads spwashi[29, role: with both the close and the value owed', () => {
    const read = parse('spwashi[29, role:')
    expect(read.completeness).toMatchObject({ complete: false, proseFallback: false })
    expect(read.completeness.holes?.map((hole) => hole.close)).toEqual([']'])
    expect(keyHoles('spwashi[29, role:')).toEqual([{ key: 'role', kind: 'parameter', at: 17, depth: 1 }])
  })

  it('reads <foo:> and <foo:>[~#foo] as a concept with its key open', () => {
    expect(keyHoles('<foo:>')).toEqual([{ key: 'foo', kind: 'binding', at: 5, depth: 1 }])
    const read = parse('<foo:>[~#foo]')
    expect(read.completeness).toMatchObject({ complete: false, proseFallback: false })
    expect(keyHoles('<foo:>[~#foo]')).toEqual([{ key: 'foo', kind: 'binding', at: 5, depth: 1 }])
    expect(read.ast!.expression).toMatchObject({
      expressions: [{ terms: [{ type: 'Capsule' }], frame: { type: 'Frame' } }],
    })
  })

  it('reads a key hole before a separator', () => {
    expect(keyHoles('{ a: , b: 1 }')).toEqual([{ key: 'a', kind: 'binding', at: 4, depth: 1 }])
    expect(keyHoles('a: ; b')).toEqual([{ key: 'a', kind: 'binding', at: 2, depth: 0 }])
  })

  it('places the empty value just after the colon, inside its binding', () => {
    type Span = { start: { offset: number }, end: { offset: number } }
    const find = (node: unknown): { span: Span, value: { span: Span } } | undefined => {
      if (!node || typeof node !== 'object') return undefined
      if ((node as { type?: string }).type === 'Binding') return node as { span: Span, value: { span: Span } }
      for (const child of Object.values(node)) {
        const hit = find(child)
        if (hit) return hit
      }
      return undefined
    }
    const binding = find(parse('a:  ').ast)!
    expect(binding.value.span.start.offset).toBe(2)
    expect(binding.value.span.end.offset).toBe(2)
    expect(binding.span.end.offset).toBe(2)
    expect(keyHoles('a:  ')).toEqual([{ key: 'a', kind: 'binding', at: 2, depth: 0 }])
  })

  it('counts only the containers around the key, not a capsule beside it', () => {
    expect(keyHoles('{a:}<x>right')).toEqual([{ key: 'a', kind: 'binding', at: 3, depth: 1 }])
    expect(keyHoles('{a:}')).toEqual([{ key: 'a', kind: 'binding', at: 3, depth: 1 }])
  })

  it('keeps a quoted key as written', () => {
    expect(keyHoles('"a b":')).toEqual([{ key: '"a b"', kind: 'binding', at: 6, depth: 0 }])
  })

  it('reads the same tree once the value is filled in', () => {
    for (const [open, filled] of [['role:', 'role: developer'], ['spwashi[29, role:]', 'spwashi[29, role: developer]'], ['<foo:>[~#foo]', '<foo: bar>[~#foo]']]) {
      const closed = parse(filled!)
      expect(closed.completeness.complete).toBe(true)
      expect(parse(open!).ast!.expression!.type).toBe(closed.ast!.expression!.type)
    }
  })
})
