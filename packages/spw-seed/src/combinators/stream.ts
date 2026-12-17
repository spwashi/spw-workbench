/**
 * Token Stream
 *
 * State management for the token stream with mark/reset for backtracking.
 */

import type { Token, Position } from '../types'

/** Where a structured read gave up: the token nothing could take, and the form it was inside. */
export interface ParseStop {
  position: Position
  found: string
  value: string
  /** The top-level form the read fell back from. */
  opener: { position: Position; found: string; value: string }
  /** At the end of a surface, the innermost bracket still owed a close. */
  unclosed?: { position: Position; value: string }
}

/**
 * A bracket left open at the end of a surface, read as a hole: the reader
 * supplies the owed close so what came before stays structure, and reports
 * the spot the close would fill. In `spwashi[29` the hole is the `[` headed
 * by `spwashi`, holding `29`, owing `]`.
 */
export interface OpenHole {
  /** The open as written, and where it stands. */
  open: { value: string; position: Position }
  /** The close the reader supplied at the end of the surface. */
  close: string
  /** Where the close is owed: the end of the surface. */
  at: Position
  /** The name written tight before the open (`spwashi` in `spwashi[`, `^door` in `^door{`), or null. */
  head: string | null
  /** What stands inside the open so far, read from its tokens with single spaces at gaps; '' when nothing does. */
  body: string
  /** The source the hole spans, from just after its open to the end of the surface. */
  inside: { start: Position; end: Position }
  /** Nesting, 0 for the outermost open bracket. The innermost hole is the last and deepest. */
  depth: number
}

export interface TokenStream {
  tokens: Token[]
  position: number
  marks: number[]  // Stack of positions for backtracking
  contextMode: 'low' | 'high'
  /**
   * Open `<<` bounds enclosing the cursor. Zero means a `>>` at the start of a
   * line closes nothing and is a stream-entry marker instead.
   */
  streamDepth: number
  /**
   * The furthest index any branch reached. Backtracking rewinds `position` but
   * never this, so it names the token nothing could take.
   */
  furthest: number
  /** True while the cursor reads the body of a capsule-led block, `~<rationale>{…}`, where prose may stand. */
  proseGround: boolean
  /** Set when a structured read falls back to prose, or ends with brackets still open. */
  stop?: ParseStop
  /** Set when the read ended with brackets open and was read as structure with their closes supplied. */
  holes?: OpenHole[]
  /**
   * When false, combinators build no rule-trace events. Errors and warnings
   * still yield. The parse sets this from its event policy so a parser stays
   * `(stream, depth)`.
   */
  keepRuleTrace: boolean
}

export function createTokenStream(
  tokens: Token[],
  contextMode: 'low' | 'high' = 'low',
  keepRuleTrace: boolean = true,
): TokenStream {
  return {
    tokens,
    position: 0,
    marks: [],
    contextMode,
    streamDepth: 0,
    furthest: 0,
    proseGround: false,
    keepRuleTrace,
  }
}

export function current(stream: TokenStream): Token {
  return stream.tokens[stream.position] ?? stream.tokens[stream.tokens.length - 1]
}

export function peek(stream: TokenStream, offset: number = 0): Token | undefined {
  return stream.tokens[stream.position + offset]
}

export function advance(stream: TokenStream): Token {
  const token = current(stream)
  if (stream.position < stream.tokens.length - 1) {
    stream.position++
    if (stream.position > stream.furthest) stream.furthest = stream.position
  }
  return token
}

export function isAtEnd(stream: TokenStream): boolean {
  return current(stream).type === 'EOF'
}

export function mark(stream: TokenStream): void {
  stream.marks.push(stream.position)
}

export function unmark(stream: TokenStream): void {
  stream.marks.pop()
}

export function reset(stream: TokenStream): void {
  const pos = stream.marks.pop()
  if (pos !== undefined) {
    stream.position = pos
  }
}

export function getPosition(stream: TokenStream): Position {
  return current(stream).span.start
}

const OPEN_TYPES = new Set(['CONTAINER_OPEN', 'CAPSULE_OPEN', 'STREAM_OPEN', 'NRANGE_OPEN'])
const CLOSE_TYPES = new Set(['CONTAINER_CLOSE', 'CAPSULE_CLOSE', 'STREAM_CLOSE', 'NRANGE_CLOSE'])
const CLOSERS: Record<string, string> = {
  '}': '{',
  ']': '[',
  ')': '(',
  '>': '<',
  '>>': '<<',
  '))': '((',
}

/** The brackets still owed a close after every token is read, outermost first. */
export function openBrackets(tokens: readonly Token[]): Token[] {
  const open: Token[] = []
  for (const token of tokens) {
    if (OPEN_TYPES.has(token.type)) open.push(token)
    else if (CLOSE_TYPES.has(token.type) && open.at(-1)?.value === CLOSERS[token.value]) open.pop()
  }
  return open
}

function innermostUnclosed(tokens: readonly Token[]): Token | undefined {
  return openBrackets(tokens).at(-1)
}

/** Read where structured parsing stopped, from the furthest any branch reached. */
export function readStop(stream: TokenStream, stall: Token): ParseStop {
  let index = stream.furthest
  while (stream.tokens[index]?.type === 'WHITESPACE' || stream.tokens[index]?.type === 'COMMENT') index++
  const deepest = stream.tokens[index] ?? stall
  const unclosed = deepest.type === 'EOF' ? innermostUnclosed(stream.tokens) : undefined
  return {
    position: deepest.span.start,
    found: deepest.type,
    value: deepest.value,
    opener: { position: stall.span.start, found: stall.type, value: stall.value },
    ...(unclosed ? { unclosed: { position: unclosed.span.start, value: unclosed.value } } : {}),
  }
}

/** A stop in words, for the warning a writer reads. */
export function describeStop(stop: ParseStop, subject: string): string {
  if (stop.unclosed) {
    const { position, value } = stop.unclosed
    return `${subject} reached the end of the surface with ${JSON.stringify(value)} from line ${position.line}, column ${position.column} still open; surface degraded to prose.`
  }
  return `${subject} stopped at ${stop.found} ${JSON.stringify(stop.value)} (line ${stop.position.line}, column ${stop.position.column}); surface degraded to prose.`
}
