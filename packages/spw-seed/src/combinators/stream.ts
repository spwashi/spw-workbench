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
  /** Where the read stopped at the end, or at a close that belongs to an outer bracket: the innermost bracket still owed its own. */
  unclosed?: { position: Position; value: string }
}

/**
 * A bracket with no close of its own, read as a hole: the reader supplies the
 * owed close so the words around it stay structure, and reports the spot the
 * close would fill. In `spwashi[29` the hole is the `[` headed by `spwashi`,
 * holding `29`, owing `]` at the end. In `{ a(one, b }` it is the `(` headed
 * by `a`, owing `)` just before the `}` that holds it.
 */
export interface OpenHole {
  /** The open as written, and where it stands. */
  open: { value: string; position: Position }
  /** The close the reader supplied. */
  close: string
  /** Where the close is owed: just before the close of the bracket that holds it, or the end of the surface. */
  at: Position
  /** The outer close it ran into (`}` in `{ a(one, b }`). Absent when the surface ended first. */
  met?: string
  /** The name written tight before the open (`spwashi` in `spwashi[`, `^door` in `^door{`), or null. */
  head: string | null
  /** What stands inside the open so far, read from its tokens with single spaces at gaps; '' when nothing does. */
  body: string
  /** The source the hole spans, from just after its open to where its close is owed. */
  inside: { start: Position; end: Position }
  /** How many brackets hold it, 0 at the top. Holes are listed as they open, so of those owed at one place the last is the innermost. */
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
  /** Set when a structured read falls back to prose, or meets a bracket still open. */
  stop?: ParseStop
  /** Set when brackets had no close of their own and the surface was read as structure with their closes supplied. */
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

/** A bracket the source never closes, and the place its close is owed. */
export interface OwedClose {
  open: Token
  /** Index of the token its close is owed before: the close of a bracket holding it, or the end of the surface. */
  before: number
  /** How many brackets hold it. */
  depth: number
}

/**
 * The brackets still owed a close, in the order they open. A close that
 * belongs to an outer bracket ends every bracket still open inside it, so in
 * `{ a(one, b }` the `(` is owed its close before the `}`. A close with no
 * open of its own is passed over.
 */
export function owedCloses(tokens: readonly Token[]): OwedClose[] {
  const open: Token[] = []
  const owed: OwedClose[] = []
  const owe = (from: number, before: number): void => {
    for (let depth = from; depth < open.length; depth++) owed.push({ open: open[depth]!, before, depth })
  }
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]!
    if (OPEN_TYPES.has(token.type)) open.push(token)
    if (!CLOSE_TYPES.has(token.type)) continue
    let own = open.length - 1
    while (own >= 0 && open[own]!.value !== CLOSERS[token.value]) own--
    if (own < 0) continue
    owe(own + 1, index)
    open.length = own
  }
  const last = tokens.length - 1
  owe(0, tokens[last]?.type === 'EOF' ? last : tokens.length)
  return owed.sort((a, b) => a.open.span.start.offset - b.open.span.start.offset)
}

/** Read where structured parsing stopped, from the furthest any branch reached. */
export function readStop(stream: TokenStream, stall: Token): ParseStop {
  let index = stream.furthest
  while (stream.tokens[index]?.type === 'WHITESPACE' || stream.tokens[index]?.type === 'COMMENT') index++
  const deepest = stream.tokens[index] ?? stall
  const unclosed = deepest.type === 'EOF' || CLOSE_TYPES.has(deepest.type)
    ? owedCloses(stream.tokens).filter(({ before }) => before === index).at(-1)?.open
    : undefined
  return {
    position: deepest.span.start,
    found: deepest.type,
    value: deepest.value,
    opener: { position: stall.span.start, found: stall.type, value: stall.value },
    ...(unclosed ? { unclosed: { position: unclosed.span.start, value: unclosed.value } } : {}),
  }
}

/** What a read ran into with a bracket still open: the close of the bracket holding it, or the end of the surface. */
export function describeMeeting(met: string | undefined, at: Position): string {
  return met ? `met ${JSON.stringify(met)} on line ${at.line}, column ${at.column}` : 'reached the end of the surface'
}

/** A stop in words, for the warning a writer reads. */
export function describeStop(stop: ParseStop, subject: string): string {
  if (stop.unclosed) {
    const { position, value } = stop.unclosed
    return `${subject} ${describeMeeting(stop.found === 'EOF' ? undefined : stop.value, stop.position)} with ${JSON.stringify(value)} from line ${position.line}, column ${position.column} still open; surface degraded to prose.`
  }
  return `${subject} stopped at ${stop.found} ${JSON.stringify(stop.value)} (line ${stop.position.line}, column ${stop.position.column}); surface degraded to prose.`
}
