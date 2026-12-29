/**
 * Connector Matcher
 *
 * Spw connectors: .. | || / -> ~> ; (+ extras from profile)
 * Digraphs (`||`, `->`, `..`) win over single-char via longest-match sort.
 */

import type { Token, ParseEvent } from '../../types'
import type { LexerState } from '../state'
import { getPosition, advance, peek, peekString, tokenEvent } from '../state'
import { DEFAULT_CONNECTOR_MAP } from '../profiles'
import { isSignedNumberAt } from './literals'

/**
 * True when `-` at `offset` stands as a binary subtraction connector between
 * two same-line terms (`a - b`, `pulse[t] - draw[t]`, `(a + b)-1`) rather than
 * a line-leading prose bullet (`- item`), a double-hyphen flag (`--flag`), or
 * an unspaced date/version slug (`2026-12-28`, `v0.2.0-alpha`).
 */
export function isInfixMinusAt(input: string, offset: number): boolean {
  if (input[offset] !== '-') return false
  const next = input[offset + 1]
  if (next === undefined || next === '-' || next === '>') return false
  const prev = offset > 0 ? input[offset - 1]! : ''
  if (!prev || prev === '-') return false

  let left = offset - 1
  while (left >= 0 && (input[left] === ' ' || input[left] === '\t')) left--
  if (left < 0 || !/[A-Za-z0-9_)\]>}%'"`]/.test(input[left]!)) return false

  // Spaced infix subtraction: `a - b`, `2026 - 11 - 26`, `pulse[t] - draw[t]`, `a - -4`
  if ((prev === ' ' || prev === '\t') && (next === ' ' || next === '\t')) {
    let right = offset + 1
    while (right < input.length && (input[right] === ' ' || input[right] === '\t')) right++
    const rhs = input[right]
    if (rhs === undefined || rhs === '\n' || rhs === '\r') return false
    if (rhs === '/' && input[right + 1] === '/') return false
    return true
  }

  // Tight subtraction immediately after a closing container: `(a + b)-1`, `pulse[t]-draw[t]`
  if (/[)\]}]/.test(prev) && !/[\s)\]},;:]/.test(next)) {
    return true
  }

  return false
}

/**
 * Match Spw connectors: .. | & / -> ~> <-> + -
 */
export function createConnectorMatcher(
  connectorMap: Record<string, string> = DEFAULT_CONNECTOR_MAP
): (
  state: LexerState,
  depth: number
) => Generator<ParseEvent, Token | null, void> {
  const tokens = Object.keys(connectorMap).sort((a, b) => b.length - a.length)

  return function* matchConnector(
    state: LexerState,
    depth: number
  ): Generator<ParseEvent, Token | null, void> {
    const start = getPosition(state)

    for (const tokenValue of tokens) {
      if (tokenValue.length === 1) {
        if (peek(state) !== tokenValue) continue
        if ((tokenValue === '+' || tokenValue === '-') && isSignedNumberAt(state.input, state.offset)) {
          continue
        }
        if (tokenValue === '-' && !isInfixMinusAt(state.input, state.offset)) {
          continue
        }
      } else if (peekString(state, tokenValue.length) !== tokenValue) {
        continue
      }

      advance(state, tokenValue.length)
      const token: Token<'CONNECTOR'> = {
        type: 'CONNECTOR',
        value: tokenValue,
        span: { start, end: getPosition(state) },
        kind: connectorMap[tokenValue],
      }
      if (state.trace !== false) yield tokenEvent('connector', token, depth)
      return token
    }

    return null
  }
}

const defaultMatcher = createConnectorMatcher()

export function* matchConnector(
  state: LexerState,
  depth: number
): Generator<ParseEvent, Token | null, void> {
  return yield* defaultMatcher(state, depth)
}
