import { describe, expect, it } from 'vitest'
import { lex } from '../lexer'
import { parse } from '../parser'
import type { OperationNode, SequenceNode } from '../types'
import {
  ancestryAtOffset,
  collectContainers,
  containerTokens,
  indexTokenBrackets,
  readActChain,
} from './ast-affordances'

describe('indexTokenBrackets', () => {
  it('pairs concentric shells with exact depths and enclosing pair lookup', () => {
    const src = '<({[a]})>,{[(<&>)]}'
    const { tokens } = lex(src, { eventPolicy: 'none' })
    const index = indexTokenBrackets(tokens)

    expect(index.unmatchedOpens).toEqual([])
    expect(index.unmatchedCloses).toEqual([])

    const aIdx = tokens.findIndex(t => t.value === 'a')
    expect(index.depthAt(aIdx)).toBe(4)
    const inner = index.enclosingPair(aIdx)!
    expect(src.slice(tokens[inner[0]]!.span.start.offset, tokens[inner[1]]!.span.end.offset)).toBe('[a]')
    expect(index.sideOf(inner[0])).toBe('open')
    expect(index.sideOf(inner[1])).toBe('close')
    expect(index.pairOf(inner[0])).toBe(inner[1])
    expect(index.pairOf(inner[1])).toBe(inner[0])

    const outer = index.enclosingPair(inner[0])!
    expect(src.slice(tokens[outer[0]]!.span.start.offset, tokens[outer[1]]!.span.end.offset)).toBe('{[a]}')
  })

  it('tracks unmatched opens and stray closes without crashing', () => {
    const openRes = lex('outer{open[x', { eventPolicy: 'none' })
    const openIdx = indexTokenBrackets(openRes.tokens)
    expect(openIdx.unmatchedOpens.map(i => openRes.tokens[i]!.value)).toEqual(['{', '['])
    expect(openIdx.unmatchedCloses).toEqual([])

    const strayRes = lex('a}b', { eventPolicy: 'none' })
    const strayIdx = indexTokenBrackets(strayRes.tokens)
    expect(strayIdx.unmatchedOpens).toEqual([])
    expect(strayIdx.unmatchedCloses.map(i => strayRes.tokens[i]!.value)).toEqual(['}'])
  })
})

describe('ancestryAtOffset & containerTokens', () => {
  it('expands selection cleanly through the four enclosing shells before the pair', () => {
    const src = '<({[a]})>,{[(<&>)]}'
    const parsed = parse(src)
    const ancestry = ancestryAtOffset(parsed.ast!, 4)! // offset 4 is `a`

    expect(ancestry.leaf.type).toBe('Identifier')
    expect(ancestry.containers.map(c => `${c.open}${c.close}`)).toEqual(['<>', '()', '{}', '[]'])
    expect(ancestry.selectionLadder.map(step => [step.start, step.end, src.slice(step.start, step.end)])).toEqual([
      [4, 5, 'a'],
      [3, 6, '[a]'],
      [2, 7, '{[a]}'],
      [1, 8, '({[a]})'],
      [0, 9, '<({[a]})>'],
      [0, 19, '<({[a]})>,{[(<&>)]}'],
    ])

    const brackets = indexTokenBrackets(parsed.tokens)
    const outerEdges = containerTokens(ancestry.containers[0]!, parsed.tokens, brackets)!
    expect(outerEdges.depth).toBe(0)
    expect(outerEdges.openToken.value).toBe('<')
    expect(outerEdges.closeToken?.value).toBe('>')
    expect(outerEdges.leftGap).toBe('start')
    expect(outerEdges.rightGap).toBe('tight')

    const innerEdges = containerTokens(ancestry.containers[3]!, parsed.tokens, brackets)!
    expect(innerEdges.depth).toBe(3)
    expect(innerEdges.openToken.value).toBe('[')
    expect(innerEdges.closeToken?.value).toBe(']')
  })

  it('distinguishes repeated atoms by UTF-16 offset without name collision', () => {
    const src = 'pantry{~jar{rice}, ~jar{flour}}'
    const parsed = parse(src)
    const first = ancestryAtOffset(parsed.ast!, 8)!  // first `jar`
    const second = ancestryAtOffset(parsed.ast!, 20)! // second `jar`

    expect(first.leaf.span.start.offset).toBe(7)
    expect(second.leaf.span.start.offset).toBe(19)
    expect(src.slice(first.leaf.span.start.offset, first.leaf.span.end.offset)).toBe('~jar{rice}')
    expect(src.slice(second.leaf.span.start.offset, second.leaf.span.end.offset)).toBe('~jar{flour}')
    expect(first.containers.map(c => c.kind)).toEqual(['body'])
    expect(second.containers.map(c => c.kind)).toEqual(['body'])
  })

  it('navigates chamber_crawl groups and returns null outside source bounds', () => {
    const src = '{ #>seal ~ ^tray }.{ ~loom ~> .field & ^vessel }.{ @reticle & *rack & !cabinet }<field>'
    const parsed = parse(src)
    const cabinetOffset = src.indexOf('cabinet')
    const ancestry = ancestryAtOffset(parsed.ast!, cabinetOffset)!
    expect(ancestry.containers.map(c => c.kind)).toEqual(['body'])
    expect(ancestry.selectionLadder[0]!.start).toBe(src.indexOf('!cabinet'))
    expect(ancestryAtOffset(parsed.ast!, -1)).toBeNull()
    expect(ancestryAtOffset(parsed.ast!, src.length)).toBeNull()
  })
})

describe('collectContainers & readActChain', () => {
  it('collects all containers in document order with parent index, depth, and sibling path', () => {
    const src = '<({[a]})>,{[(<&>)]}'
    const parsed = parse(src)
    const indexed = collectContainers(parsed.ast!)
    expect(indexed.map(item => [item.index, item.parentIndex, item.depth, item.path, `${item.container.open}${item.container.close}`])).toEqual([
      [0, null, 0, [0], '<>'],
      [1, 0, 1, [0, 0], '()'],
      [2, 1, 2, [0, 0, 0], '{}'],
      [3, 2, 3, [0, 0, 0, 0], '[]'],
      [4, null, 0, [1], '{}'],
      [5, 4, 1, [1, 0], '[]'],
      [6, 5, 2, [1, 0, 0], '()'],
      [7, 6, 3, [1, 0, 0, 0], '<>'],
    ])
  })

  it('parses capsule-adjacent and glued = / ! forms cleanly and flattens act chains', () => {
    for (const src of ['<x>=', '<=x>', '!=name', '==name', 'name!=', 'name==']) {
      const parsed = parse(src)
      expect(parsed.errors, src).toHaveLength(0)
      expect(parsed.warnings, src).toHaveLength(0)
      expect(parsed.completeness.complete, src).toBe(true)
      expect(parsed.completeness.proseFallback, src).toBe(false)
    }

    const prefix = ((parse('!=name').ast!.expression as SequenceNode).expressions[0]!.terms[0]) as OperationNode
    const prefixChain = readActChain(prefix)
    expect(prefixChain.direction).toBe('prefix')
    expect(prefixChain.steps.map(s => s.operator.value)).toEqual(['!', '='])
    expect(prefixChain.steps[1]!.node.operatorLabel?.value).toBe('name')

    const postfix = ((parse('name!=').ast!.expression as SequenceNode).expressions[0]!.terms[0]) as OperationNode
    const postfixChain = readActChain(postfix)
    expect(postfixChain.direction).toBe('postfix')
    expect(postfixChain.steps.map(s => s.operator.value)).toEqual(['!', '='])
    expect(postfixChain.operand?.type).toBe('Identifier')

    const capPostfix = ((parse('<x>=').ast!.expression as SequenceNode).expressions[0]!.terms[0]) as OperationNode
    const capChain = readActChain(capPostfix)
    expect(capChain.direction).toBe('postfix')
    expect(capChain.steps.map(s => s.operator.value)).toEqual(['='])
    expect(capChain.operand?.type).toBe('Capsule')
  })
})
