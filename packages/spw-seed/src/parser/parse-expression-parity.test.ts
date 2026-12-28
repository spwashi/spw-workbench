import { describe, expect, it } from 'vitest'
import { parse } from './parse'
import { parseExpression } from './parse-expression'
import type { SeedExpressionNode } from '../types'

function unwrappedDocExpression(input: string): SeedExpressionNode | undefined {
  const root = parse(input).ast?.expression
  if (root?.type === 'Sequence' && root.expressions.length === 1 && !root.separators?.length) {
    return root.expressions[0]
  }
  return root
}

describe('parse() vs parseExpression() parity', () => {
  const structuredSpecimens = [
    '#[episode]{ ~[scene]{ a } ![change]{ b } *[verify]{ c } }',
    'word<concept>(scene)[mode]{body}',
    'editor@cut[rough]{a}',
    '~launch[soft]{a}<audience>',
    'maya@[picture]{a}',
    '?page(phone)[slow]{a}<audit>',
    '<({[a]})>,{[(<&>)]}',
    '{ #>seal ~ ^tray }.{ ~loom ~> .field & ^vessel }.{ @reticle & *rack & !cabinet }<field>',
    '{d_omega} ~ <boundary>{omega}',
    '#:layer\n#[episode]{ a }',
  ]

  it.each(structuredSpecimens)('produces identical AST and completeness for %s', (source) => {
    const doc = parse(source)
    const expr = parseExpression(source)

    expect(doc.success).toBe(true)
    expect(expr.success).toBe(true)
    expect(doc.errors).toEqual([])
    expect(expr.errors).toEqual([])
    expect(doc.warnings).toEqual([])
    expect(expr.warnings).toEqual([])
    expect(doc.completeness.complete).toBe(true)
    expect(expr.completeness.complete).toBe(true)
    expect(doc.completeness.proseFallback).toBe(false)
    expect(expr.completeness.proseFallback).toBe(false)
    expect(expr.ast).toEqual(unwrappedDocExpression(source))
  })

  it('documents the intentional incomplete/trailing-token contract split between document and standalone expression parsing', () => {
    // Unclosed brackets: identical hole AST, but parseExpression marks success: false because the expression is not whole.
    const openDoc = parse('outer{open')
    const openExpr = parseExpression('outer{open')
    expect(openDoc.completeness.complete).toBe(false)
    expect(openExpr.completeness.complete).toBe(false)
    expect(openDoc.completeness.proseFallback).toBe(false)
    expect(openExpr.completeness.proseFallback).toBe(false)
    expect(openExpr.ast).toEqual(unwrappedDocExpression('outer{open'))
    expect(openDoc.success).toBe(true)
    expect(openExpr.success).toBe(false)

    // Trailing stray closer: parseExpression preserves the structured prefix and reports the unread suffix explicitly.
    const strayExpr = parseExpression('#[episode]{ a } )')
    expect(strayExpr.success).toBe(false)
    expect(strayExpr.completeness.complete).toBe(false)
    expect(strayExpr.completeness.remaining.text).toBe(')')
    expect(strayExpr.errors).toHaveLength(1)
  })
})
