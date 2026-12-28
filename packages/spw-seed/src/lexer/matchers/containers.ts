/**
 * Container Matcher
 *
 * Container delimiters: ( ) [ ] { }
 */

import type { Token, ParseEvent, ContainerKind } from '../../types'
import type { LexerState } from '../state'
import { getPosition, advance, peek, peekString, tokenEvent } from '../state'

const OPEN_CONTAINERS: Readonly<Record<string, ContainerKind>> = { '(': '(', '[': '[', '{': '{' }
const CLOSE_CONTAINERS: Readonly<Record<string, ContainerKind>> = { ')': ')', ']': ']', '}': '}' }

/**
 * True when `((` at `offset` is closed by a matching `))` at the same depth,
 * distinguishing n-ranges (`f((a))`) from nested scope parens (`O((V + E) log V)`).
 */
export function hasMatchingNRangeClose(input: string, offset: number): boolean {
  let depth = 0
  for (let i = offset + 2; i < input.length; i++) {
    const ch = input[i]!
    if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch
      i++
      while (i < input.length && input[i] !== quote && input[i] !== '\n') {
        if (input[i] === '\\') i++
        i++
      }
      continue
    }
    if (ch === '(') {
      depth++
      continue
    }
    if (ch === ')') {
      if (depth === 0) return input[i + 1] === ')'
      depth--
    }
  }
  return false
}

/**
 * Match container delimiters: ( ) [ ] { } plus streaming/n-range/capsule shells
 */
export function* matchContainer(
  state: LexerState,
  depth: number
): Generator<ParseEvent, Token | null, void> {
  const start = getPosition(state)
  const two = peekString(state, 2)
  const char = peek(state)

  // Streaming << >>
  if (two === '<<') {
    advance(state, 2)
    state.streamDepth = (state.streamDepth ?? 0) + 1
    const token: Token<'STREAM_OPEN'> = {
      type: 'STREAM_OPEN',
      value: '<<',
      span: { start, end: getPosition(state) },
      kind: '<<' as ContainerKind,
    }
    if (state.trace !== false) yield tokenEvent('streamOpen', token, depth)
    return token
  }
  // >> closes a stream only while one is open; otherwise it is two capsule closes, as in <a<b>>, read one > at a time.
  if (two === '>>' && (state.streamDepth ?? 0) > 0) {
    advance(state, 2)
    state.streamDepth = (state.streamDepth ?? 0) - 1
    const token: Token<'STREAM_CLOSE'> = {
      type: 'STREAM_CLOSE',
      value: '>>',
      span: { start, end: getPosition(state) },
      kind: '>>' as ContainerKind,
    }
    if (state.trace !== false) yield tokenEvent('streamClose', token, depth)
    return token
  }

  // N-range (( )) — only open as an n-range when a matching )) closes it at depth 0,
  // so nested scopes like O((V + E) log V) lex as two single ( opens.
  if (two === '((' && hasMatchingNRangeClose(state.input, state.offset)) {
    advance(state, 2)
    state.nrangeDepth = (state.nrangeDepth ?? 0) + 1
    const token: Token<'NRANGE_OPEN'> = {
      type: 'NRANGE_OPEN',
      value: '((',
      span: { start, end: getPosition(state) },
      kind: '((' as ContainerKind,
    }
    if (state.trace !== false) yield tokenEvent('nrangeOpen', token, depth)
    return token
  }
  // )) closes an n-range only while one is open; otherwise it is two scope closes, as in x(a(b)), read one ) at a time.
  if (two === '))' && (state.nrangeDepth ?? 0) > 0) {
    advance(state, 2)
    state.nrangeDepth = (state.nrangeDepth ?? 0) - 1
    const token: Token<'NRANGE_CLOSE'> = {
      type: 'NRANGE_CLOSE',
      value: '))',
      span: { start, end: getPosition(state) },
      kind: '))' as ContainerKind,
    }
    if (state.trace !== false) yield tokenEvent('nrangeClose', token, depth)
    return token
  }

  // Capsule shell < >
  if (char === '<') {
    advance(state)
    const token: Token<'CAPSULE_OPEN'> = {
      type: 'CAPSULE_OPEN',
      value: '<',
      span: { start, end: getPosition(state) },
      kind: '<' as ContainerKind,
    }
    if (state.trace !== false) yield tokenEvent('capsuleOpen', token, depth)
    return token
  }
  if (char === '>') {
    advance(state)
    const token: Token<'CAPSULE_CLOSE'> = {
      type: 'CAPSULE_CLOSE',
      value: '>',
      span: { start, end: getPosition(state) },
      kind: '>' as ContainerKind,
    }
    if (state.trace !== false) yield tokenEvent('capsuleClose', token, depth)
    return token
  }

  if (char in OPEN_CONTAINERS) {
    advance(state)
    const token: Token<'CONTAINER_OPEN'> = {
      type: 'CONTAINER_OPEN',
      value: char,
      span: { start, end: getPosition(state) },
      kind: OPEN_CONTAINERS[char],
    }
    if (state.trace !== false) yield tokenEvent('container', token, depth)
    return token
  }

  if (char in CLOSE_CONTAINERS) {
    advance(state)
    const token: Token<'CONTAINER_CLOSE'> = {
      type: 'CONTAINER_CLOSE',
      value: char,
      span: { start, end: getPosition(state) },
      kind: CLOSE_CONTAINERS[char],
    }
    if (state.trace !== false) yield tokenEvent('container', token, depth)
    return token
  }

  return null
}
