/**
 * Literal Matchers
 *
 * String, number, and boolean literals.
 */

import type { Token, ParseEvent } from '../../types'
import type { LexerState } from '../state'
import { getPosition, advance, peek, peekString, isAtEnd, tokenEvent, errorEvent } from '../state'

/** Bare HTTP(S) is one literal. Quote URLs containing Spw delimiters. */
export function* matchHttpUrl(
  state: LexerState,
  depth: number
): Generator<ParseEvent, Token | null, void> {
  if (peek(state) !== 'h' && peek(state) !== 'H') return null
  const scheme = /^https?:\/\//i.exec(peekString(state, 8))
  if (!scheme) return null

  const start = getPosition(state)
  let end = start.offset + scheme[0].length
  // Leave an empty authority (including "https:// note") to the ordinary rules.
  if (!/[\p{L}\p{N}]/u.test(state.input[end] ?? '')) return null
  while (end < state.input.length && !/[\s,;()[\]{}<>"'`]/.test(state.input[end]!)) end++
  advance(state, end - start.offset)
  const token: Token<'STRING'> = {
    type: 'STRING',
    kind: 'url',
    value: state.input.slice(start.offset, end),
    span: { start, end: getPosition(state) },
  }
  if (state.trace !== false) yield tokenEvent('url', token, depth)
  return token
}

/**
 * Match string literals: "..." or '...'
 */
export function createStringMatcher(allowedQuotes: string[] = ['"', "'"]) {
  const allowed = new Set(allowedQuotes)
  return function* matchString(
    state: LexerState,
    depth: number
  ): Generator<ParseEvent, Token | null, void> {
    const quote = peek(state)
    if (!allowed.has(quote)) return null

    const start = getPosition(state)
    let value = quote
    advance(state)

    let closed = false
    while (!isAtEnd(state)) {
      const char = peek(state)

      if (char === '\\' && !isAtEnd(state)) {
        // Escape sequence
        value += char
        advance(state)
        if (!isAtEnd(state)) {
          value += peek(state)
          advance(state)
        }
        continue
      }

      if (char === quote) {
        value += char
        advance(state)
        closed = true
        break
      }

      if (char === '\n') {
        break
      }

      value += char
      advance(state)
    }

    if (!closed) {
      yield errorEvent('string', start, {
        message: 'Unterminated string literal',
        expected: [quote],
        found: isAtEnd(state) ? 'end of input' : 'newline',
        recoverable: true,
      }, depth)
    }

    const token: Token<'STRING'> = {
      type: 'STRING',
      value,
      span: { start, end: getPosition(state) },
      kind: quote,
    }

    if (state.trace !== false) yield tokenEvent('string', token, depth)

    return token
  }
}

// Default string matcher (both quote styles)
export const matchString = createStringMatcher()

/**
 * Match number literals: 123, -30, 45.67, 1.5e-3, 280ms, -24dB, 440Hz
 */
export function* matchNumber(
  state: LexerState,
  depth: number
): Generator<ParseEvent, Token | null, void> {
  const start = getPosition(state)
  const first = peek(state)
  let value = ''

  if (first === '-') {
    const prev = state.offset > 0 ? state.input[state.offset - 1]! : ''
    if (!/[0-9]/.test(peek(state, 1)) || (prev && /[A-Za-z0-9_)\]>}]/.test(prev))) {
      return null
    }
    value += '-'
    advance(state)
  } else if (!/[0-9]/.test(first)) {
    return null
  }

  // Integer part
  let intDigits = ''
  while (!isAtEnd(state) && /[0-9]/.test(peek(state))) {
    intDigits += peek(state)
    advance(state)
  }
  value += intDigits

  // Decimal part
  if (peek(state) === '.' && /[0-9]/.test(peek(state, 1))) {
    value += peek(state)
    advance(state)
    while (!isAtEnd(state) && /[0-9]/.test(peek(state))) {
      value += peek(state)
      advance(state)
    }
  }

  // Scientific exponent (e.g. 1e3, 2.5e-4) when not part of a longer hex/identifier token
  if (peek(state) === 'e' || peek(state) === 'E') {
    const sign = peek(state, 1) === '+' || peek(state, 1) === '-' ? 1 : 0
    let expLen = 0
    while (/[0-9]/.test(peek(state, 1 + sign + expLen))) expLen++
    const afterExp = peek(state, 1 + sign + expLen)
    if (expLen > 0 && (!afterExp || !/[A-Za-z0-9_.-]/.test(afterExp))) {
      value += peekString(state, 1 + sign + expLen)
      advance(state, 1 + sign + expLen)
    }
  }

  // Inline unit suffix (e.g. 280ms, -24dB, 440Hz, 8kb) when purely alphabetic and cleanly terminated
  let unit: string | undefined
  if (/[A-Za-z]/.test(peek(state))) {
    let unitLen = 0
    while (/[A-Za-z]/.test(peek(state, unitLen))) unitLen++
    const afterUnit = peek(state, unitLen)
    const candidate = peekString(state, unitLen)
    const looksLikeHexTail = intDigits.length >= 6 && /^[a-f]+$/i.test(candidate)
    if (unitLen > 0 && unitLen <= 8 && !looksLikeHexTail && (!afterUnit || !/[0-9_.-]/.test(afterUnit))) {
      unit = candidate
      value += candidate
      advance(state, unitLen)
    }
  }

  const token: Token<'NUMBER'> = {
    type: 'NUMBER',
    value,
    span: { start, end: getPosition(state) },
    ...(unit ? { unit } : {}),
  }

  if (state.trace !== false) yield tokenEvent('number', token, depth)

  return token
}

/**
 * Match boolean literals: true, false
 */
export function* matchBoolean(
  state: LexerState,
  depth: number
): Generator<ParseEvent, Token | null, void> {
  const start = getPosition(state)

  for (const bool of ['true', 'false']) {
    if (peekString(state, bool.length) === bool) {
      const nextChar = peek(state, bool.length)
      if (nextChar && /[a-zA-Z0-9_]/.test(nextChar)) continue
      // A hyphen joining it to more word is part of a name (true-story, false-positive).
      const afterHyphen = nextChar === '-' ? peek(state, bool.length + 1) : undefined
      if (afterHyphen && /[a-zA-Z0-9_]/.test(afterHyphen)) continue

      advance(state, bool.length)
      const token: Token<'BOOLEAN'> = {
        type: 'BOOLEAN',
        value: bool,
        span: { start, end: getPosition(state) },
      }
      if (state.trace !== false) yield tokenEvent('boolean', token, depth)
      return token
    }
  }

  return null
}
