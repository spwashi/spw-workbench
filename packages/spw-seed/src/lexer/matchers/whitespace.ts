/**
 * Whitespace Matcher
 */

import type { Token, ParseEvent } from '../../types'
import type { LexerState } from '../state'
import { getPosition, advance, peek, isAtEnd, tokenEvent } from '../state'

/**
 * Match whitespace characters
 */
export function* matchWhitespace(
  state: LexerState,
  depth: number
): Generator<ParseEvent, Token | null, void> {
  const start = getPosition(state)
  let value = ''

  while (!isAtEnd(state) && /\s/.test(peek(state))) {
    value += peek(state)
    advance(state)
  }

  if (value.length === 0) return null

  const token: Token<'WHITESPACE'> = {
    type: 'WHITESPACE',
    value,
    span: { start, end: getPosition(state) },
  }

  if (state.trace !== false) yield tokenEvent('whitespace', token, depth)

  return token
}
