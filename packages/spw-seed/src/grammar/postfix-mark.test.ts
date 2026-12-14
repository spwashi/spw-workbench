import { describe, expect, it } from 'vitest'
import { previewAST } from '../instrumentation/preview'
import { parse } from '../parser'
import type { ExpressionNode, IdentifierNode, OperationNode, ParameterNode, SequenceNode } from '../types'

function sequence(source: string): SequenceNode {
  const result = parse(source, { eventPolicy: 'none' })
  expect(result.errors).toEqual([])
  expect(result.ast?.expression.type).toBe('Sequence')
  return result.ast!.expression as SequenceNode
}

function head(expr: ExpressionNode | undefined): OperationNode | IdentifierNode | undefined {
  return expr?.terms[0] as OperationNode | IdentifierNode | undefined
}

describe('postfix marks glued to a name', () => {
  it('keeps a mark glued after a name on that name', () => {
    const [only] = sequence('foo=').expressions
    const op = head(only) as OperationNode
    expect(op.type).toBe('Operation')
    expect(op.position).toBe('postfix')
    expect(op.operator.value).toBe('=')
    expect((op.subject as IdentifierNode).token.value).toBe('foo')
  })

  it('wraps a chain nearest the name first', () => {
    const op = head(sequence('ba!!').expressions[0]) as OperationNode
    expect(op.operator.value).toBe('!')
    expect(op.position).toBe('postfix')
    const inner = op.subject as OperationNode
    expect(inner.position).toBe('postfix')
    expect(inner.operator.value).toBe('!')
    expect((inner.subject as IdentifierNode).token.value).toBe('ba')
  })

  it('leaves a tight join for the next expression and keeps the mark that sits before it', () => {
    const exprs = sequence('foo=@(<bar>)').expressions
    expect(exprs).toHaveLength(2)
    const op = head(exprs[0]) as OperationNode
    expect(op.position).toBe('postfix')
    expect(op.operator.value).toBe('=')
    expect((op.subject as IdentifierNode).token.value).toBe('foo')
    expect((head(exprs[1]) as OperationNode).operator.value).toBe('@')
  })

  it('does not take a tight join off the gap between two names', () => {
    const exprs = sequence('foo~bar').expressions
    expect(exprs).toHaveLength(2)
    expect(head(exprs[0])?.type).toBe('Identifier')
    expect((head(exprs[1]) as OperationNode).operator.value).toBe('~')
  })

  it('keeps a spaced mark on the following word', () => {
    const exprs = sequence('key = value').expressions
    expect(exprs).toHaveLength(2)
    expect(head(exprs[0])?.type).toBe('Identifier')
    const op = head(exprs[1]) as OperationNode
    expect(op.position).not.toBe('postfix')
    expect(op.operator.value).toBe('=')
  })

  it('keeps a mark that opens a slot as that slot\'s operation', () => {
    const exprs = sequence('foo=[x]').expressions
    expect(head(exprs[0])?.type).toBe('Identifier')
    expect((head(exprs[1]) as OperationNode).operator.value).toBe('=')
  })

  it('leaves a prefix mark in front of its name', () => {
    const op = head(sequence('=foo').expressions[0]) as OperationNode
    expect(op.position).not.toBe('postfix')
    expect(op.operator.value).toBe('=')
  })

  it('wraps heterogeneous postfix chains nearest-first (door~!) and preserves order in previewAST', () => {
    const ast = parse('door~!', { eventPolicy: 'none' }).ast!
    const exprs = (ast.expression as SequenceNode).expressions
    expect(exprs).toHaveLength(1)
    const outer = head(exprs[0]) as OperationNode
    expect(outer.position).toBe('postfix')
    expect(outer.operator.value).toBe('!')
    const inner = outer.subject as OperationNode
    expect(inner.position).toBe('postfix')
    expect(inner.operator.value).toBe('~')
    expect((inner.subject as IdentifierNode).token.value).toBe('door')
    expect(previewAST(ast)).toBe('door~!')
  })

  it('binds prefix runs right-to-left without treating the second mark as postfix (~!ba, $#tag)', () => {
    const exprs = sequence('~!ba').expressions
    expect(exprs).toHaveLength(1)
    const outer = head(exprs[0]) as OperationNode
    expect(outer.operator.value).toBe('~')
    expect(outer.position).not.toBe('postfix')
    const inner = outer.subject as OperationNode
    expect(inner.operator.value).toBe('!')
    expect(inner.position).not.toBe('postfix')
    expect(inner.operatorLabel?.value).toBe('ba')
  })

  it('does not cross whitespace after a bare prefix mark (asks = #geometry)', () => {
    const exprs = sequence('asks = #geometry').expressions
    expect(exprs).toHaveLength(3)
    expect((head(exprs[1]) as OperationNode).position).not.toBe('postfix')
    const third = head(exprs[2]) as OperationNode
    expect(third.operator.value).toBe('#')
    expect(third.operatorLabel?.value).toBe('geometry')
  })

  it('keeps tight frame stamps and constructor assignments intact ([reg=facet], may_change=#[#tokens])', () => {
    const stamped = sequence('.{ a = 1 }[reg=facet]').expressions[0]!
    const params = stamped.frame!.content as ParameterNode[]
    expect(params).toHaveLength(2)
    expect(head(params[0]!.value as ExpressionNode)?.type).toBe('Identifier')
    const rhs = head(params[1]!.value as ExpressionNode) as OperationNode
    expect(rhs.position).not.toBe('postfix')
    expect(rhs.operator.value).toBe('=')

    const setAssign = sequence('may_change=#[#tokens]').expressions
    expect((head(setAssign[0]) as IdentifierNode).type).toBe('Identifier')
  })
})
