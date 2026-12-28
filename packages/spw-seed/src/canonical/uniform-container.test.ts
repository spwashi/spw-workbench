import { describe, expect, it } from 'vitest'
import { parse, parseExpression } from '../parser'
import type { SequenceNode, BodyNode, FrameNode, CapsuleNode, ScopeNode } from '../types'
import {
  CONTAINER_BOUNDARIES,
  asUniformContainer,
  fillTypedHole,
  invertPermutation,
  permuteShells,
  readPairedShells,
  reverseShells,
} from './uniform-container'

describe('uniform container view & boundary descriptors', () => {
  it('unifies Capsule, Scope, Body, and Frame while preserving native Frame parameter sugar', () => {
    const parsed = parse('<({[role: editor, quiet]})>')
    expect(parsed.errors).toHaveLength(0)
    const seq = parsed.ast!.expression as SequenceNode
    const cap = seq.expressions[0]!.terms[0] as CapsuleNode
    const capView = asUniformContainer(cap)
    expect(capView.kind).toBe('capsule')
    expect(capView.open).toBe('<')
    expect(capView.close).toBe('>')
    expect(capView.boundary).toEqual(CONTAINER_BOUNDARIES.capsule)
    expect(capView.children).toHaveLength(1)
    expect(capView.frameParameters).toBeUndefined()

    const scope = (capView.children[0] as any).terms[0] as ScopeNode
    const scopeView = asUniformContainer(scope)
    expect(scopeView.kind).toBe('scope')
    expect(scopeView.boundary.adhesion).toBe('elastic_sleeve')
    expect(scopeView.boundary.openSide).toBe('inward')
    expect(scopeView.boundary.closeSide).toBe('outward')

    const body = (scopeView.children[0] as any).terms[0] as BodyNode
    const bodyView = asUniformContainer(body)
    expect(bodyView.kind).toBe('body')
    expect(bodyView.boundary.adhesion).toBe('selective_chamber')

    const frame = (bodyView.children[0] as any).terms[0] as FrameNode
    const frameView = asUniformContainer(frame)
    expect(frameView.kind).toBe('frame')
    expect(frameView.boundary.adhesion).toBe('rigid_collar')
    expect(frameView.children).toHaveLength(2)
    expect(frameView.frameParameters).toBe(frame.content)
    expect(frameView.joinSpans.map(j => j?.value)).toEqual([','])
  })

  it('handles repeated atoms with distinct UTF-16 spans', () => {
    const src = 'pantry{~jar{rice}, ~jar{flour}}'
    const parsed = parse(src)
    expect(parsed.errors).toHaveLength(0)
    const expr = (parsed.ast!.expression as SequenceNode).expressions[0]!
    const bodyView = asUniformContainer(expr.body!)
    expect(bodyView.children).toHaveLength(2)
    expect(bodyView.joinSpans.map(j => [j?.value, j?.span.start.offset, j?.span.end.offset])).toEqual([
      [',', 17, 18],
    ])
    const firstSpan = bodyView.children[0]!.span
    const secondSpan = bodyView.children[1]!.span
    expect(src.slice(firstSpan.start.offset, firstSpan.end.offset)).toBe('~jar{rice}')
    expect(src.slice(secondSpan.start.offset, secondSpan.end.offset)).toBe('~jar{flour}')
    expect(firstSpan.start.offset).not.toBe(secondSpan.start.offset)
  })
})

describe('paired_turn concentric shells', () => {
  const source = '<({[a]})>,{[(<&>)]}'

  it('exposes parse/parseExpression parity, exact comma join span, and peer shells', () => {
    const doc = parse(source)
    const standalone = parseExpression(source)
    expect(doc.errors).toHaveLength(0)
    expect(standalone.errors).toHaveLength(0)
    expect(doc.success).toBe(true)
    expect(standalone.success).toBe(true)

    const seq = doc.ast!.expression as SequenceNode
    const standaloneSeq = standalone.ast as SequenceNode
    expect(standaloneSeq.type).toBe('Sequence')
    expect(standaloneSeq.expressions).toHaveLength(2)

    const view = readPairedShells(seq)
    expect(view.peers).toHaveLength(2)
    expect(view.joinSpans).toHaveLength(1)
    expect(view.joinSpans[0]!.value).toBe(',')
    expect(view.joinSpans[0]!.span.start.offset).toBe(9)
    expect(view.joinSpans[0]!.span.end.offset).toBe(10)

    const left = view.peers[0]!
    const right = view.peers[1]!
    expect(left.shells.map(s => s.open)).toEqual(['<', '(', '{', '['])
    expect(left.nucleus?.span.start.offset).toBe(4)
    expect(left.nucleus?.span.end.offset).toBe(5)
    expect(source.slice(left.nucleus!.span.start.offset, left.nucleus!.span.end.offset)).toBe('a')

    expect(right.shells.map(s => s.open)).toEqual(['{', '[', '(', '<'])
    expect(right.nucleus?.span.start.offset).toBe(14)
    expect(right.nucleus?.span.end.offset).toBe(15)
    expect(source.slice(right.nucleus!.span.start.offset, right.nucleus!.span.end.offset)).toBe('&')
  })

  it('reverses left peer twice to recover the exact source while preserving the right peer', () => {
    const seq1 = parse(source).ast!.expression as SequenceNode
    const turn1 = reverseShells(source, seq1, 0)!
    expect(turn1.kind).toBe('reverse')
    expect(turn1.after).toBe('[{(<a>)}],{[(<&>)]}')
    expect(turn1.after.slice(9)).toBe(source.slice(9))

    const seq2 = parse(turn1.after).ast!.expression as SequenceNode
    const turn2 = reverseShells(turn1.after, seq2, 0)!
    expect(turn2.after).toBe(source)
  })

  it('keeps permutation 3421 distinct from reversal and invertible via 4312', () => {
    expect(invertPermutation([3, 4, 2, 1])).toEqual([4, 3, 1, 2])
    const seq1 = parse(source).ast!.expression as SequenceNode
    const perm = permuteShells(source, seq1, 0, [3, 4, 2, 1])!
    expect(perm.kind).toBe('permute')
    expect(perm.after).toBe('{[(<a>)]},{[(<&>)]}')
    expect(perm.after).not.toBe('[{(<a>)}],{[(<&>)]}')
    expect(perm.inverse).toEqual([4, 3, 1, 2])

    const seq2 = parse(perm.after).ast!.expression as SequenceNode
    const back = permuteShells(perm.after, seq2, 0, perm.inverse!)!
    expect(back.after).toBe(source)
  })

  it('fills & only when an explicit target span is chosen, keeping the donor intact', () => {
    const seq = parse(source).ast!.expression as SequenceNode
    const view = readPairedShells(seq)
    const leftNucleus = view.peers[0]!.nucleus!
    const rightNucleus = view.peers[1]!.nucleus!
    expect(rightNucleus.type).toBe('Operation')

    const filled = fillTypedHole(
      source,
      { peerIndex: 1, span: { start: rightNucleus.span.start.offset, end: rightNucleus.span.end.offset } },
      { peerIndex: 0, span: { start: leftNucleus.span.start.offset, end: leftNucleus.span.end.offset } },
    )!
    expect(filled.kind).toBe('fill')
    expect(filled.after).toBe('<({[a]})>,{[(<a>)]}')
    expect(filled.after.slice(0, 10)).toBe('<({[a]})>,')

    // Rejects out-of-bounds or empty spans.
    expect(fillTypedHole(source, { peerIndex: 1, span: { start: 14, end: 99 } }, { peerIndex: 0, span: { start: 4, end: 5 } })).toBeNull()
  })

  it('preserves non-BMP UTF-16 offsets through double reversal with a single code-point lexer error', () => {
    const nonBmp = '<({[🌾]})>,{[(<&>)]}'
    const doc = parse(nonBmp)
    // A single non-BMP code point emits 1 tokenize error (whole surrogate pair),
    // while structural spans stay UTF-16 accurate.
    expect(doc.errors).toHaveLength(1)
    expect((doc.errors[0]!.data as { found?: string }).found).toBe('🌾')

    const seq = doc.ast!.expression as SequenceNode
    const view = readPairedShells(seq)
    expect(view.joinSpans[0]!.span.start.offset).toBe(10)
    expect(view.joinSpans[0]!.span.end.offset).toBe(11)
    expect(nonBmp.slice(10, 11)).toBe(',')
    expect(view.peers[1]!.span.start.offset).toBe(11)
    expect(view.peers[1]!.span.end.offset).toBe(20)

    const turn1 = reverseShells(nonBmp, seq, 0)!
    expect(turn1.after).toBe('[{(<🌾>)}],{[(<&>)]}')
    const seq2 = parse(turn1.after).ast!.expression as SequenceNode
    const turn2 = reverseShells(turn1.after, seq2, 0)!
    expect(turn2.after).toBe(nonBmp)
  })
})

describe('chamber_crawl & container-headed parity', () => {
  it('parses all three dot-joined chamber_crawl groups and trailing <field> identically in parse() and parseExpression()', () => {
    const crawl = '{ #>seal ~ ^tray }.{ ~loom ~> .field & ^vessel }.{ @reticle & *rack & !cabinet }<field>'
    const doc = parse(crawl)
    const expr = parseExpression(crawl)
    expect(doc.errors).toHaveLength(0)
    expect(doc.warnings).toHaveLength(0)
    expect(expr.errors).toHaveLength(0)
    expect(expr.warnings).toHaveLength(0)
    expect(doc.completeness.complete).toBe(true)
    expect(expr.completeness.complete).toBe(true)

    const seq = doc.ast!.expression as SequenceNode
    expect(seq.expressions.map(e => [e.span.start.offset, e.span.end.offset])).toEqual([
      [0, 18],
      [18, 48],
      [48, 87],
    ])
    const exprSeq = expr.ast as SequenceNode
    expect(exprSeq.expressions).toHaveLength(3)
  })

  it('maintains parse() and parseExpression() parity on frame-stamped, reordered, and persona forms', () => {
    const specimens = [
      '#[episode]{ ~[scene]{ a } ![change]{ b } *[verify]{ c } }',
      'word<concept>(scene)[mode]{body}',
      'editor@cut[rough]{a}',
      '~launch[soft]{a}<audience>',
    ]
    for (const s of specimens) {
      const doc = parse(s)
      const expr = parseExpression(s)
      expect(doc.errors, s).toHaveLength(0)
      expect(expr.errors, s).toHaveLength(0)
      expect(doc.completeness.complete, s).toBe(true)
      expect(expr.completeness.complete, s).toBe(true)
      expect(expr.ast?.type, s).toBe('Expression')
    }
  })
})
