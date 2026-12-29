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
 * True when `+` or `-` at `offset` opens a signed numeric literal rather than
 * acting as an infix connector between two terms.
 */
export function isSignedNumberAt(input: string, offset: number): boolean {
  const ch = input[offset]
  if (ch !== '-' && ch !== '+') return false
  if (!/[0-9]/.test(input[offset + 1] ?? '')) return false
  const prev = offset > 0 ? input[offset - 1]! : ''
  return !prev || !/[A-Za-z0-9_)\]>}%]/.test(prev)
}

/**
 * Match number literals: 123, -30, +4, 1_000_000, 45.67, 0.000_1, 1.5e-3, 280ms, -24dB, 440Hz
 */
export function* matchNumber(
  state: LexerState,
  depth: number
): Generator<ParseEvent, Token | null, void> {
  const start = getPosition(state)
  const first = peek(state)
  let value = ''

  if (first === '-' || first === '+') {
    if (!isSignedNumberAt(state.input, state.offset)) {
      return null
    }
    value += first
    advance(state)
  } else if (!/[0-9]/.test(first)) {
    return null
  }

  // Integer part, including strict 3-digit thousands groups (`1_000`, `1_090_000`)
  // when leading digit is non-zero and the run does not continue as an `_` slug (`0_0_24_24`, `4_5_to_1`).
  let intDigits = ''
  while (!isAtEnd(state) && /[0-9]/.test(peek(state))) {
    intDigits += peek(state)
    advance(state)
  }
  if (
    intDigits.length >= 1
    && intDigits.length <= 3
    && intDigits[0] !== '0'
    && peek(state) === '_'
  ) {
    let groupSpan = 0
    while (
      peek(state, groupSpan) === '_'
      && /[0-9]/.test(peek(state, groupSpan + 1))
      && /[0-9]/.test(peek(state, groupSpan + 2))
      && /[0-9]/.test(peek(state, groupSpan + 3))
    ) {
      groupSpan += 4
    }
    const afterGroups = peek(state, groupSpan)
    if (groupSpan > 0 && (!afterGroups || !/[0-9_]/.test(afterGroups))) {
      const grouped = peekString(state, groupSpan)
      intDigits += grouped
      advance(state, groupSpan)
    }
  }
  value += intDigits

  // Decimal part, including underscore-grouped fractional digits (`0.000_001`)
  if (peek(state) === '.' && /[0-9]/.test(peek(state, 1))) {
    value += peek(state)
    advance(state)
    while (!isAtEnd(state) && /[0-9]/.test(peek(state))) {
      value += peek(state)
      advance(state)
    }
    if (peek(state) === '_' && /[0-9]/.test(peek(state, 1))) {
      let fracSpan = 0
      while (peek(state, fracSpan) === '_' && /[0-9]/.test(peek(state, fracSpan + 1))) {
        fracSpan += 1
        while (/[0-9]/.test(peek(state, fracSpan))) fracSpan += 1
      }
      const afterFrac = peek(state, fracSpan)
      if (fracSpan > 0 && afterFrac !== '_') {
        value += peekString(state, fracSpan)
        advance(state, fracSpan)
      }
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
