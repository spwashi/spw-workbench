/**
 * Punctuation Matchers
 *
 * Dot, colon, comma, and comparison operators.
 */

import type { Token, ParseEvent } from '../../types'
import type { LexerState } from '../state'
import { getPosition, advance, peek, peekString, tokenEvent } from '../state'

/**
 * Match dot (.)
 *
 * Used for modifier chains and dotpaths.
 * Note: `..` is handled by the connector matcher, and decimals are handled by the number matcher.
 */
// eslint-disable-next-line require-yield -- Deprecated stub; maintains Generator interface for lexer pipeline compatibility
export function* matchDot(
  _state: LexerState,
  _depth: number
): Generator<ParseEvent, Token | null, void> {
  // Dot (.) is now handled as an OPERATOR (Ground) in matchers/operators.ts
  // This matcher is deprecated but kept for potential modifier-access logic if needed later
  return null
}

/**
 * Match colon
 */
export function* matchColon(
  state: LexerState,
  depth: number
): Generator<ParseEvent, Token | null, void> {
  if (peek(state) !== ':') return null
  // Make sure it's not ::
  if (peek(state, 1) === ':') return null

  const start = getPosition(state)
  advance(state)

  const token: Token<'COLON'> = {
    type: 'COLON',
    value: ':',
    span: { start, end: getPosition(state) },
  }

  if (state.trace !== false) yield tokenEvent('colon', token, depth)

  return token
}

/**
 * Match comma
 */
export function* matchComma(
  state: LexerState,
  depth: number
): Generator<ParseEvent, Token | null, void> {
  if (peek(state) !== ',') return null

  const start = getPosition(state)
  advance(state)

  const token: Token<'COMMA'> = {
    type: 'COMMA',
    value: ',',
    span: { start, end: getPosition(state) },
  }

  if (state.trace !== false) yield tokenEvent('comma', token, depth)

  return token
}

const TWO_CHAR_COMPARISONS: ReadonlySet<string> = new Set(['==', '!=', '<=', '>='])

/**
 * Match two-char comparison digraphs: == != <= >=
 *
 * Kept non-core in the grammar: `<` / `>` are capsule delimiters, `=` is
 * configuration/binding, `!` is action, and `<=` collides with `<=>`
 * (see .spw/caches/journal/2026-11-14-marks-memory-timing.spw:508).
 */
export function* matchComparison(
  state: LexerState,
  depth: number
): Generator<ParseEvent, Token | null, void> {
  const start = getPosition(state)
  const twoChar = peekString(state, 2)

  if (TWO_CHAR_COMPARISONS.has(twoChar)) {
    advance(state, 2)
    const token: Token<'COMPARISON'> = {
      type: 'COMPARISON',
      value: twoChar,
      span: { start, end: getPosition(state) },
      kind: twoChar,
    }
    if (state.trace !== false) yield tokenEvent('comparison', token, depth)
    return token
  }

  return null
}
