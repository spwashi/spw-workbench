import { describe, expect, it } from 'vitest'
import { lex } from '../lexer'
import { parse } from '../parser'
import { ancestryAtOffset, containerTokens, indexTokenBrackets } from './ast-affordances'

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
