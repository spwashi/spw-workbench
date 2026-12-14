import { projectONFForValue } from '../normalize-construction'
import { describe, expect, it } from 'vitest'
import { lex } from '../lexer'
import { normalizeToONF } from '../normalize'
import { parse } from '../parser'
import { previewAST } from '../instrumentation/preview'
import type { ExpressionNode, IdentifierNode, OperationNode, SequenceNode } from '../types'

const MARKS = ['!', '^', '~', '?', '*', '=', '@', '#', '.', '&', '$', '%'] as const

function expressions(source: string): ExpressionNode[] {
  const result = parse(source, { eventPolicy: 'none' })
  expect(result.errors).toEqual([])
  expect(result.ast?.expression.type).toBe('Sequence')
  return (result.ast!.expression as SequenceNode).expressions
}

describe('symmetric prefix and postfix operator combinations', () => {
  it.each([
    ['~!ba', '~', '!', 'ba'],
    ['!~ba', '!', '~', 'ba'],
    ['~*cell', '~', '*', 'cell'],
    ['*~cell', '*', '~', 'cell'],
    ['%$store', '%', '$', 'store'],
    ['$%store', '$', '%', 'store'],
    ['#$store', '#', '$', 'store'],
    ['@~lens', '@', '~', 'lens'],
    ['@.ground', '@', '.', 'ground'],
    ['~.field', '~', '.', 'field'],
  ])('chains prefix %s right-to-left (nearest mark binds operand first)', (source, outerMark, innerMark, label) => {
    const [expr] = expressions(source)
    expect(expr).toBeDefined()
    const outer = expr!.terms[0] as OperationNode
    expect(outer.type).toBe('Operation')
    expect(outer.operator.value).toBe(outerMark)
    expect(outer.position).not.toBe('postfix')
    const inner = outer.subject as OperationNode
    expect(inner.type).toBe('Operation')
    expect(inner.operator.value).toBe(innerMark)
    expect(inner.position).not.toBe('postfix')
    expect(inner.operatorLabel?.value).toBe(label)
    expect(previewAST(parse(source).ast)).toBe(source)

    const onf = normalizeToONF(expr!)
    expect(onf.sigil).toBe(outerMark)
    expect(onf.args[0]?.sigil).toBe(innerMark)
    expect(onf.args[0]?.frames.label).toBe(label)
  })

  it.each([
    ['ba~!', '!', '~', 'ba'],
    ['ba!~', '~', '!', 'ba'],
    ['cell~*', '*', '~', 'cell'],
    ['cell*~', '~', '*', 'cell'],
    ['store%$', '$', '%', 'store'],
    ['store$%', '%', '$', 'store'],
  ])('chains postfix %s left-to-right (nearest mark binds operand first)', (source, outerMark, innerMark, word) => {
    const [expr] = expressions(source)
    const outer = expr!.terms[0] as OperationNode
    expect(outer.position).toBe('postfix')
    expect(outer.operator.value).toBe(outerMark)
    const inner = outer.subject as OperationNode
    expect(inner.position).toBe('postfix')
    expect(inner.operator.value).toBe(innerMark)
    expect((inner.subject as IdentifierNode).token.value).toBe(word)
    expect(previewAST(parse(source).ast)).toBe(source)

    const onf = normalizeToONF(expr!)
    expect(onf.sigil).toBe(outerMark)
    expect(onf.frames.fixity).toBe('postfix')
    expect(onf.args[0]?.sigil).toBe(innerMark)
    expect(onf.args[0]?.frames.fixity).toBe('postfix')
  })

  it('never absorbs a written operator mark across all 144 prefix, postfix, and framed pairs', () => {
    for (const a of MARKS) {
      for (const b of MARKS) {
        for (const src of [`${a}${b}name`, `name${a}${b}`, `${a}${b}[x]`, `${a}[x]${b}`, `[x]${a}${b}`]) {
          const toks = lex(src).tokens.filter(t => t.type !== 'EOF' && t.type !== 'WHITESPACE')
          const parsed = parse(src, { eventPolicy: 'none' })
          if (parsed.errors.length || parsed.warnings.length || parsed.ast?.expression.type === 'Prose') continue
          if (toks.some(t => t.type === 'PARTICLE' || t.type === 'COMPARISON' || (t.type === 'CONNECTOR' && t.value.length > 1))) continue
          const tree = JSON.stringify(parsed.ast!.expression)
          const written = toks.filter(t => t.type === 'OPERATOR').length
          const kept = (tree.match(/"type":"OPERATOR"/g) ?? []).length + (tree.match(/"type":"Reference"/g) ?? []).length
          expect(kept, `mark absorbed in ${src}`).toBeGreaterThanOrEqual(written)
        }
      }
    }
  })

  it('stops at duplicate same-line slots instead of leaking them onto ExpressionNode', () => {
    const persp = expressions('maya@cut[rough]{rain} [extra]')
    expect(persp).toHaveLength(2)
    const op = persp[0]!.terms[0] as OperationNode
    expect(op.observer?.token.value).toBe('maya')
    expect(persp[0]!.frame).toBeUndefined()

    const prefix = expressions('?remember[rough]{rain} [extra]')
    expect(prefix).toHaveLength(2)
    expect(prefix[0]!.frame).toBeUndefined()
  })
})

describe('transforms supply a prefix operand without changing the written tree', () => {
  it('expresses all 144 pairs with two arrows and every non-fused pair with one', () => {
    const fused = new Set(['!=', '==', '~#', '..'])
    for (const outer of MARKS) for (const inner of MARKS) {
      const sources = [`rain -> ${inner} -> ${outer}`]
      if (!fused.has(outer + inner)) sources.push(`rain -> ${outer}${inner}`)
      if (!fused.has(inner + outer)) sources.push(`rain${inner}${outer}`)
      for (const source of sources) {
        const parsed = parse(source, { eventPolicy: 'none' })
        expect(parsed.completeness.complete, source).toBe(true)
        const tree = normalizeToONF(parsed.ast!)
        const before = JSON.stringify(tree)
        const { node } = projectONFForValue(tree)
        expect(node, source).toMatchObject({
          sigil: outer, args: [{ sigil: inner, args: [{ sigil: '_', frames: { value: 'rain' } }] }],
        })
        expect(JSON.stringify(tree)).toBe(before)
      }
    }
  })

  it('keeps prose and trailing separators separate from stages', () => {
    expect(lex('rain -> !# -> ~').tokens.filter(t => t.type === 'OPERATOR').map(t => t.value)).toEqual(['!', '#', '~'])
    expect(lex('# -> !').tokens[0]?.type).toBe('COMMENT')
    expect(lex('rain -> # note').tokens.some(t => t.type === 'COMMENT')).toBe(true)
    for (const source of ['docs/', 'rain..', 'rain ->', 'rain |']) {
      expect(() => normalizeToONF(parse(source).ast!)).not.toThrow()
    }
  })
})
