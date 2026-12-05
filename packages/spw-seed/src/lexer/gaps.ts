import type { GapClass, Token, TokenGap } from '../types'

function isGapAnchor(token: Token): boolean {
  return token.type !== 'WHITESPACE' && token.type !== 'COMMENT' && token.type !== 'EOF'
}

function countLineBreaks(raw: string): number {
  return raw.match(/\r\n|\r|\n/g)?.length ?? 0
}

/**
 * The class of one interval: tight with nothing in it, open within a line,
 * cadence across lines, episode across a blank line, a line holding nothing
 * but whitespace. A comment on a line of its own is commentary, not a break,
 * so a gap that crosses only comment lines is a cadence however many line
 * breaks it holds; TokenGap.lineBreaks still counts every one.
 */
export function classifyGap(raw: string): GapClass {
  if (raw.length === 0) return 'tight'
  const lines = raw.split(/\r\n|\r|\n/)
  if (lines.length === 1) return 'open'
  return lines.slice(1, -1).some((line) => line.trim() === '') ? 'episode' : 'cadence'
}

/**
 * Classify exact source intervals between adjacent lexical anchors.
 * Whitespace and comments remain available as trivia token indices rather than
 * being flattened into an anonymous width.
 */
export function classifyTokenGaps(source: string, tokens: readonly Token[]): TokenGap[] {
  const anchors = tokens
    .map((token, tokenIndex) => ({ token, tokenIndex }))
    .filter(({ token }) => isGapAnchor(token))
  const gaps: TokenGap[] = []

  for (let index = 0; index < anchors.length - 1; index++) {
    const left = anchors[index]!
    const right = anchors[index + 1]!
    const startOffset = left.token.span.end.offset
    const endOffset = right.token.span.start.offset
    const raw = source.slice(startOffset, endOffset)
    const triviaTokenIndices: number[] = []

    for (let tokenIndex = left.tokenIndex + 1; tokenIndex < right.tokenIndex; tokenIndex++) {
      const token = tokens[tokenIndex]
      if (token?.type === 'WHITESPACE' || token?.type === 'COMMENT') {
        triviaTokenIndices.push(tokenIndex)
      }
    }

    gaps.push({
      index,
      class: classifyGap(raw),
      raw,
      span: { start: left.token.span.end, end: right.token.span.start },
      leftTokenIndex: left.tokenIndex,
      rightTokenIndex: right.tokenIndex,
      triviaTokenIndices,
      lineBreaks: countLineBreaks(raw),
    })
  }

  return gaps
}

/**
 * Stamp `leftGap` and `rightGap` directly onto every non-trivia, non-EOF anchor
 * token in `tokens` so downstream grammar rules and tools can inspect gap
 * topology in O(1) without rescanning trivia.
 */
export function stampTokenGapEdges(source: string, tokens: Token[]): void {
  const anchors: Token[] = []
  for (const tok of tokens) {
    if (isGapAnchor(tok)) anchors.push(tok)
  }
  if (anchors.length === 0) return

  anchors[0]!.leftGap = 'start'
  for (let i = 0; i < anchors.length - 1; i++) {
    const left = anchors[i]!
    const right = anchors[i + 1]!
    const edge = classifyGap(source.slice(left.span.end.offset, right.span.start.offset))
    left.rightGap = edge
    right.leftGap = edge
  }
  anchors[anchors.length - 1]!.rightGap = 'end'
}
