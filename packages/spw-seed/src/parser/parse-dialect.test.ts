import { describe, it, expect } from 'vitest'
import { parse } from './parse'
import { parseExpression } from './parse-expression'
import type { ExpressionNode, OperationNode, ParticleNode, SequenceNode } from '../types'

describe('parse dialect detection', () => {
  it('reports Spw.b by default', () => {
    const r = parse('^["x"]{ a: 1 }\n')
    expect(r.success).toBe(true)
    expect(r.dialect).toBe('Spw.b')
  })

  it('detects Spw.l and preprocesses newlines', () => {
    const r = parse('^seed[Q @profile:Spw.l]\na\nb\n')
    expect(r.dialect).toBe('Spw.l')
    expect(r.dialectPreprocessed).toBe(true)
  })

  it('emits machine lint warnings for Spw.m', () => {
    const r = parse('^seed[M @profile:Spw.m]\n^"old"{\n}\n')
    expect(r.dialect).toBe('Spw.m')
    expect(r.warnings.some(w => w.rule === 'dialect.machine_lint')).toBe(true)
  })

  it('respects autoDialect: false', () => {
    const r = parse('^seed[Q @profile:Spw.l]\n^["x"]{}\n', { autoDialect: false })
    expect(r.dialect).toBeUndefined()
    expect(r.dialectPreprocessed).toBeFalsy()
  })

  it('option dialect overrides header', () => {
    const r = parse('^seed[Q @profile:Spw.l]\n^["x"]{ a: 1 }\n', { dialect: 'Spw.b' })
    expect(r.dialect).toBe('Spw.b')
    expect(r.dialectSource).toBe('option')
  })

  it('supports comment-safe Spw.q in both parse() and parseExpression()', () => {
    const query = '# Comment line\n#:dialect Spw.q\n~./target // inline comment\n'
    const full = parse(query)
    expect(full.success).toBe(true)
    expect(full.dialect).toBe('Spw.q')

    const inline = parseExpression('~./target', { dialect: 'Spw.q' })
    expect(inline.success).toBe(true)
    expect(inline.dialect).toBe('Spw.q')
  })

  it('binds tight stance particles ($#:lens, =#:claim) and tight $ introspection ($%[a, b], $#dialect)', () => {
    const r = parse('$#:lens =#:claim $%[a, b] $#dialect\n')
    expect(r.success).toBe(true)
    const seq = r.ast!.expression as SequenceNode
    const p0 = (seq.expressions[0] as ExpressionNode).terms[0] as ParticleNode
    const p1 = (seq.expressions[1] as ExpressionNode).terms[0] as ParticleNode
    const opMeasure = (seq.expressions[2] as ExpressionNode).terms[0] as OperationNode
    const opTag = (seq.expressions[3] as ExpressionNode).terms[0] as OperationNode

    expect(p0).toMatchObject({ type: 'Particle', aim: ':', stance: { value: '$' }, name: { value: 'lens' } })
    expect(p1).toMatchObject({ type: 'Particle', aim: ':', stance: { value: '=' }, name: { value: 'claim' } })
    expect(opMeasure.operator.value).toBe('$')
    expect((opMeasure.subject as OperationNode)?.operator.value).toBe('%')
    expect(opTag.operator.value).toBe('$')
    expect((opTag.subject as OperationNode)?.operator.value).toBe('#')
  })
})
