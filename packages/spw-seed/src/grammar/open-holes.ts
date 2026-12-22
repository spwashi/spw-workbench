/**
 * Open Holes
 *
 * A bracket with no close of its own used to cost the structure around it.
 * Here the reader supplies each owed close and reads again: just before the
 * close of the bracket that holds it (`{ a(one, b }` reads as
 * `{ a(one, b) }`), or at the end of the surface (`spwashi[29` reads as
 * `spwashi[29]`). When that read is whole, the structure stands and each
 * supplied close is reported as a hole, so a host can offer the open spot
 * (`spwashi[` waiting on `]`) instead of guessing it from text. When it is
 * not whole, the caller degrades to prose as before.
 */

import type { ParseEvent, ParseResult, SequenceNode, Token, TokenType } from '../types'
import {
  type OpenHole,
  type OwedClose,
  type ParseStop,
  type TokenStream,
  createTokenStream,
  current,
  describeMeeting,
  owedCloses,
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

/** Each bracket owed a close as a hole, in the order they open. */
export function describeOpenHoles(tokens: readonly Token[], owed: readonly OwedClose[]): OpenHole[] {
  return owed.map(({ open, before, depth }) => {
    const index = tokens.indexOf(open)
    const end = tokens[before]!
    return {
      open: { value: open.value, position: open.span.start },
      close: CLOSE_OF[open.value]?.value ?? open.value,
      at: end.span.start,
      ...(end.type === 'EOF' ? {} : { met: end.value }),
      head: headBefore(tokens, index),
      body: bodyText(tokens, index + 1, before),
      inside: { start: open.span.end, end: end.span.start },
      depth,
    }
  })
}

/** Holes in groups, one for each place closes are owed, places in the order they stand. */
export function holesByPlace(holes: readonly OpenHole[]): OpenHole[][] {
  const places = new Map<number, OpenHole[]>()
  for (const hole of holes) {
    const place = places.get(hole.at.offset)
    if (place) place.push(hole)
    else places.set(hole.at.offset, [hole])
  }
  return [...places].sort(([a], [b]) => a - b).map(([, place]) => place)
}

/** The closes owed at one place, as a writer would type them: innermost first. */
export function closesOwed(place: readonly OpenHole[]): string {
  return place.map((hole) => hole.close).reverse().join('')
}

/** The holes owed at one place in words, for the warning a writer reads. */
export function describeHoles(place: readonly OpenHole[], subject: string): string {
  const inner = place.at(-1)!
  const where = `line ${inner.open.position.line}, column ${inner.open.position.column}`
  const named = inner.head ? `${inner.head}${inner.open.value}` : JSON.stringify(inner.open.value)
  const more = place.length > 1 ? ` (${place.length} brackets open)` : ''
  return `${subject} ${describeMeeting(inner.met, inner.at)} with ${named} from ${where} still open${more}; read as a hole owed ${JSON.stringify(closesOwed(place))}.`
}

/** The tokens with each owed close supplied at its place, innermost first where several share one. */
function withClosesSupplied(tokens: readonly Token[], owed: readonly OwedClose[]): Token[] {
  const supplied = new Map<number, Token[]>()
  for (const { open, before } of owed) {
    const close = CLOSE_OF[open.value]!
    const at = tokens[before]!
    const here = supplied.get(before) ?? []
    here.unshift({
      type: close.type,
      value: close.value,
      kind: close.value,
      span: { start: at.span.start, end: at.span.start },
      leftGap: 'tight',
      rightGap: at.type === 'EOF' ? 'end' : 'tight',
    } as Token)
    supplied.set(before, here)
  }
  return tokens.flatMap((token, index) => [...(supplied.get(index) ?? []), token])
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
  if (!stop.unclosed || stream.tokens.at(-1)?.type !== 'EOF') return undefined
  const owed = owedCloses(stream.tokens)
  if (owed.length === 0 || owed.some(({ open }) => !CLOSE_OF[open.value])) return undefined

  const closed = createTokenStream(withClosesSupplied(stream.tokens, owed), stream.contextMode, false)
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
  return { result, holes: describeOpenHoles(stream.tokens, owed) }
}

/**
 * The warnings a hole read leaves in place of the prose-degradation one: one
 * for each place closes are owed, at the innermost bracket open there.
 */
export function openHoleWarnings(
  holes: readonly OpenHole[],
  stop: ParseStop,
  rule: string,
  subject: string,
  depth: number,
): ParseEvent[] {
  return holesByPlace(holes).map((place) => {
    const inner = place.at(-1)!
    return {
      type: 'warning',
      rule,
      position: inner.open.position,
      data: {
        message: describeHoles(place, subject),
        code: 'open-hole',
        found: foundAt(inner),
        stop,
        holes: place,
      },
      timestamp: performance.now(),
      depth,
    } as ParseEvent
  })
}

/** The kind of token a hole ran into: the outer close, or the end. */
export function foundAt(hole: OpenHole): TokenType {
  return Object.values(CLOSE_OF).find((close) => close.value === hole.met)?.type ?? 'EOF'
}
