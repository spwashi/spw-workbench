/**
 * Open Holes
 *
 * A surface that ends with brackets still open used to read as prose: the
 * structure before the open was lost with it. Here the reader supplies each
 * owed close at the end of the surface and reads again. When that read is
 * whole, the structure stands and each supplied close is reported as a hole,
 * so a host can offer the open spot (`spwashi[` waiting on `]`) instead of
 * guessing it from text. When it is not whole, the caller degrades to prose
 * as before.
 */

import type { ParseEvent, ParseResult, SequenceNode, Token, TokenType } from '../types'
import {
  type OpenHole,
  type ParseStop,
  type TokenStream,
  createTokenStream,
  current,
  openBrackets,
  skipWhitespace,
} from '../combinators'
import { sequenceNode } from './expressions'

const CLOSE_OF: Record<string, { type: TokenType; value: string }> = {
  '[': { type: 'CONTAINER_CLOSE', value: ']' },
  '{': { type: 'CONTAINER_CLOSE', value: '}' },
  '(': { type: 'CONTAINER_CLOSE', value: ')' },
  '<': { type: 'CAPSULE_CLOSE', value: '>' },
  '<<': { type: 'STREAM_CLOSE', value: '>>' },
  '((': { type: 'NRANGE_CLOSE', value: '))' },
}

/** Token kinds that can name a container when written tight against its open. */
const HEAD_TYPES = new Set<TokenType>(['IDENTIFIER', 'OPERATOR', 'NUMBER', 'PHRASE', 'STRING', 'DOT', 'TEXT', 'HOLE'])

const tight = (left: Token, right: Token): boolean => left.span.end.offset === right.span.start.offset

const isSpace = (token: Token): boolean => token.type === 'WHITESPACE' || token.type === 'COMMENT' || token.type === 'EOF'

/**
 * The name written before `tokens[index]` on the same line: a run of
 * name-like tokens with no gap inside it (`spwashi` in `spwashi[`, `^door` in
 * `^door{`, `note` in `note {`). Null when a line break, a separator or
 * another bracket stands there.
 */
function headBefore(tokens: readonly Token[], index: number): string | null {
  const open = tokens[index]!
  let end = index
  while (end > 0 && tokens[end - 1]!.type === 'WHITESPACE') end--
  const last = tokens[end - 1]
  if (!last || !HEAD_TYPES.has(last.type) || last.span.end.line !== open.span.start.line) return null
  let start = end - 1
  while (start > 0 && HEAD_TYPES.has(tokens[start - 1]!.type) && tight(tokens[start - 1]!, tokens[start]!)) start--
  return tokens.slice(start, end).map((token) => token.value).join('')
}

/** The tokens from `from` up to `to`, joined as written with one space wherever the source had a gap. */
function bodyText(tokens: readonly Token[], from: number, to: number): string {
  let text = ''
  let previous: Token | undefined
  for (let i = from; i < to; i++) {
    const token = tokens[i]!
    if (isSpace(token)) continue
    if (previous && !tight(previous, token)) text += ' '
    text += token.value
    previous = token
  }
  return text
}

/** Each open bracket as a hole, outermost first, owed its close at `end`. */
export function describeOpenHoles(tokens: readonly Token[], open: readonly Token[], end: Token): OpenHole[] {
  return open.map((token, depth) => {
    const index = tokens.indexOf(token)
    return {
      open: { value: token.value, position: token.span.start },
      close: CLOSE_OF[token.value]?.value ?? token.value,
      at: end.span.start,
      head: headBefore(tokens, index),
      body: bodyText(tokens, index + 1, tokens.length),
      inside: { start: token.span.end, end: end.span.start },
      depth,
    }
  })
}

/** A hole report in words, for the warning a writer reads. */
export function describeHoles(holes: readonly OpenHole[], subject: string): string {
  const inner = holes.at(-1)!
  const where = `line ${inner.open.position.line}, column ${inner.open.position.column}`
  const named = inner.head ? `${inner.head}${inner.open.value}` : JSON.stringify(inner.open.value)
  const more = holes.length > 1 ? ` (${holes.length} brackets open)` : ''
  return `${subject} reached the end of the surface with ${named} from ${where} still open${more}; read as a hole owed ${JSON.stringify(holes.map((hole) => hole.close).reverse().join(''))}.`
}

/** The stream's tokens with each owed close supplied, innermost first, just before the end. */
function withClosesSupplied(tokens: readonly Token[], open: readonly Token[]): Token[] {
  const end = tokens.at(-1)!
  const closes: Token[] = [...open].reverse().map((token) => {
    const close = CLOSE_OF[token.value]!
    return {
      type: close.type,
      value: close.value,
      kind: close.value,
      span: { start: end.span.start, end: end.span.start },
      leftGap: 'tight',
      rightGap: 'end',
    } as Token
  })
  return [...tokens.slice(0, -1), ...closes, end]
}

export interface OpenHoleRead {
  result: ParseResult<SequenceNode>
  holes: OpenHole[]
}

/**
 * Read the stream again from `from` (where the structured read began) with
 * the owed closes supplied. Returns the read and its holes when the read is whole, with no
 * errors, and reaches the end; leaves `stream` at its end in that case and
 * untouched otherwise.
 *
 * The second read's events are dropped: the first read already traced the
 * same tokens, and yielding them again would repeat its warnings. Only the
 * caller's hole warning reports this read.
 */
export function readOpenHoles(
  stream: TokenStream,
  stop: ParseStop,
  depth: number,
  from: number,
): OpenHoleRead | undefined {
  if (!stop.unclosed) return undefined
  const end = stream.tokens.at(-1)
  if (!end || end.type !== 'EOF') return undefined
  const open = openBrackets(stream.tokens)
  if (open.length === 0 || open.some((token) => !CLOSE_OF[token.value])) return undefined

  const closed = createTokenStream(withClosesSupplied(stream.tokens, open), stream.contextMode, false)
  closed.position = from
  closed.furthest = from
  closed.proseGround = stream.proseGround

  const read = sequenceNode(closed, depth)
  let step = read.next()
  let failed = false
  while (!step.done) {
    if (step.value.type === 'error') failed = true
    step = read.next()
  }
  const result = step.value
  skipWhitespace(closed)
  if (failed || !result.success || result.consumed === 0 || current(closed).type !== 'EOF') return undefined

  stream.position = stream.tokens.length - 1
  return { result, holes: describeOpenHoles(stream.tokens, open, end) }
}

/** The warning a hole read leaves in place of the prose-degradation one. */
export function openHoleWarning(
  holes: OpenHole[],
  stop: ParseStop,
  rule: string,
  subject: string,
  depth: number,
): ParseEvent {
  const inner = holes.at(-1)!
  return {
    type: 'warning',
    rule,
    position: inner.open.position,
    data: {
      message: describeHoles(holes, subject),
      code: 'open-hole',
      found: stop.found,
      stop,
      holes,
    },
    timestamp: performance.now(),
    depth,
  } as ParseEvent
}
