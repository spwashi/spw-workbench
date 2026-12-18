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

  it('reads the words on both sides of a spaced mark the same way', () => {
    const exprs = sequence('key = value').expressions
    expect(exprs).toHaveLength(3)
    expect(head(exprs[0])?.type).toBe('Identifier')
    const op = head(exprs[1]) as OperationNode
    expect(op.position).not.toBe('postfix')
    expect(op.operator.value).toBe('=')
    expect(op.modifiers).toBeUndefined()
    expect(head(exprs[2])?.type).toBe('Identifier')
    expect(sequence('a ! b').expressions).toHaveLength(3)
    // A name glued to a bracket still charges the mark, as does a valence word.
    expect((head(sequence('^ name["x"]').expressions[0]) as OperationNode).modifiers?.modifiers[0]?.value).toBe('name')
    expect((head(sequence('k = boon').expressions[1]) as OperationNode).modifiers?.modifiers[0]?.value).toBe('boon')
  })

  it('reads a mark between a name and its bracket as one thing, the bracket its slot', () => {
    const exprs = sequence('foo=[x]').expressions
    expect(exprs).toHaveLength(1)
    const op = head(exprs[0]) as OperationNode
    expect(op).toMatchObject({ type: 'Operation', position: 'postfix', afterMark: ['frame'], slotOrder: ['frame'] })
    expect(op.operator.value).toBe('=')
    expect(op.subject?.type).toBe('Identifier')
    expect(op.frame?.content).toHaveLength(1)
    for (const [source, mark, slot] of [['x%[count]', '%', 'frame'], ['x#[a, b]', '#', 'frame'], ['x.{role}', '.', 'body'], ['x*(a)', '*', 'scope']] as const) {
      const one = sequence(source).expressions
      expect(one).toHaveLength(1)
      expect(head(one[0])).toMatchObject({ position: 'postfix', afterMark: [slot] })
      expect((head(one[0]) as OperationNode).operator.value).toBe(mark)
    }
  })

  it('reads the mark after a name\'s own bracket with its next bracket as one thing', () => {
    const exprs = sequence('spwashi[29, role: developer].{role}').expressions
    expect(exprs).toHaveLength(1)
    const op = head(exprs[0]) as OperationNode
    expect(op.operator.value).toBe('.')
    expect(op.slotOrder).toEqual(['frame', 'body'])
    expect(op.afterMark).toEqual(['body'])
  })

  it('leaves a bracket to its own root where the mark cannot take it', () => {
    // Two marks: the last acts on the bracket as its value.
    expect(sequence('may_change=#[a, b]').expressions).toHaveLength(2)
    // A join mark goes to the right.
    expect(sequence('x^[role]').expressions).toHaveLength(2)
    // The head already holds a bracket of that kind.
    expect(sequence('x[a]%[b]').expressions).toHaveLength(2)
    // Spaced, the bracket is not written against the mark.
    expect(sequence('x% [a]').expressions).toHaveLength(2)
    // An operation head already holds a bracket of that kind.
    expect(sequence('!foo[a]%[b]').expressions).toHaveLength(2)
    expect(sequence('!foo{a}%{b}').expressions).toHaveLength(2)
  })

  it('treats a head that is itself a bracket as holding that kind', () => {
    // The dots walk between three whole holds, as before marks took brackets.
    expect(sequence('{hinge}.{frame}.{key}').expressions).toHaveLength(3)
    expect(sequence('[a]%[b]').expressions).toHaveLength(2)
    expect(sequence('(a)!(b)').expressions).toHaveLength(2)
    // A bracket of another kind is still the mark's.
    const [one] = sequence('{a}%[b]').expressions
    expect(head(one)).toMatchObject({ position: 'postfix', afterMark: ['frame'] })
  })

  it('lets each mark in a chain take its own bracket', () => {
    // A bracket the first mark took is its own, so the next mark takes the
    // next bracket, nearest the head first.
    const walk = sequence('a.{b}.{c}').expressions
    expect(walk).toHaveLength(1)
    const outer = head(walk[0]) as any
    expect(outer).toMatchObject({ position: 'postfix', afterMark: ['body'] })
    expect(outer.subject).toMatchObject({ type: 'Operation', position: 'postfix', afterMark: ['body'] })
    expect(sequence('a.{b}.{c}.{d}').expressions).toHaveLength(1)
    expect(sequence('spw.{layer}.{feature}').expressions).toHaveLength(1)
    expect(sequence('x%[a]%[b]').expressions).toHaveLength(1)
    expect(sequence('x%[a]![b]').expressions).toHaveLength(1)
    // A bracket written on the head, not taken by a mark, still holds its kind.
    expect(sequence('x[a]%[b]').expressions).toHaveLength(2)
    expect(sequence('!foo[a]%[b]').expressions).toHaveLength(2)
    expect(sequence('{hinge}.{frame}.{key}').expressions).toHaveLength(3)
  })

  it('keeps reading slots and marks after the mark\'s bracket', () => {
    const body = sequence('x%[a]{b}').expressions
    expect(body).toHaveLength(1)
    expect(head(body[0])).toMatchObject({ position: 'postfix', slotOrder: ['frame', 'body'], afterMark: ['frame', 'body'] })
    const marked = sequence('x%[a]!').expressions
    expect(marked).toHaveLength(1)
    const outer = head(marked[0]) as OperationNode
    expect(outer.operator.value).toBe('!')
    expect(outer.subject).toMatchObject({ type: 'Operation', position: 'postfix', afterMark: ['frame'] })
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
