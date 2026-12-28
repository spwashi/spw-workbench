import { describe, expect, it } from 'vitest'
import { parse, parseExpression } from '../parser'
import { normalizeToONF } from '../normalize'
import type { ConditionNode, OperationNode, SequenceNode } from '../types'

describe('frame conditions', () => {
  it.each([
    ['?[latency <= 400]', '<='],
    ['?[retries >= 3]', '>='],
    ['?[status == ok]', '=='],
    ['?[state != closed]', '!='],
  ])('parses %s as a ConditionNode inside Frame without prose fallback', (src, expectedOp) => {
    const doc = parse(src)
    const expr = parseExpression(src)
    expect(doc.errors).toHaveLength(0)
    expect(doc.warnings).toHaveLength(0)
    expect(doc.completeness.complete).toBe(true)
    expect(doc.completeness.proseFallback).toBe(false)
    expect(expr.errors).toHaveLength(0)
    expect(expr.completeness.complete).toBe(true)

    const op = (doc.ast!.expression as SequenceNode).expressions[0]!.terms[0] as OperationNode
    expect(op.type).toBe('Operation')
    const cond = op.frame!.content[0] as ConditionNode
    expect(cond.type).toBe('Condition')
    expect(cond.operator.value).toBe(expectedOp)

    const onf = normalizeToONF(cond)
    expect(onf.sigil).toBe('?')
  })

  it('supports mixed parameters and conditions inside one frame', () => {
    const src = '?[mode: fast, latency <= 400, retries != 0]'
    const doc = parse(src)
    expect(doc.errors).toHaveLength(0)
    expect(doc.warnings).toHaveLength(0)
    expect(doc.completeness.complete).toBe(true)
    const op = (doc.ast!.expression as SequenceNode).expressions[0]!.terms[0] as OperationNode
    expect(op.frame!.content.map(item => item.type)).toEqual(['Parameter', 'Condition', 'Condition'])
  })

  it('keeps ordinary frames and parameters unchanged', () => {
    const src = '#[episode]{ ~[scene]{ a } }'
    const doc = parse(src)
    expect(doc.errors).toHaveLength(0)
    expect(doc.completeness.complete).toBe(true)
    const op = (doc.ast!.expression as SequenceNode).expressions[0]!.terms[0] as OperationNode
    expect(op.frame!.content[0]!.type).toBe('Parameter')
  })
})
