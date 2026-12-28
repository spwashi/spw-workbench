/**
 * Lexer State Management
 *
 * State tracking and position helpers for the lexer.
 */

import type { ErrorEventData, ParseEvent, Position, Token, TokenEventData } from '../types'

// ============================================================================
// Lexer State
// ============================================================================

export interface LexerState {
  input: string
  offset: number
  line: number
  column: number
  /** N-ranges (( … )) open and not yet closed: )) closes one only while one is open, and is two ) otherwise. */
  nrangeDepth?: number
  /** Opt-in flag to fuse `((` / `))` as n-range delimiters (default false: plain nested parens). */
  nrangeDelimiters?: boolean
  /** Opt-in flag to fuse `==`, `!=`, `<=`, `>=` as COMPARISON digraphs (default false). */
  comparisonDigraphs?: boolean
  /** Streams << … >> open and not yet closed: >> closes one only while one is open, and is two > otherwise. */
  streamDepth?: number
  /** When false (eventPolicy !== 'trace'), matchers skip allocating and yielding per-token trace events. */
  trace?: boolean
}

export function createLexerState(input: string): LexerState {
  return {
    input,
    offset: 0,
    line: 1,
    column: 1,
    nrangeDepth: 0,
    streamDepth: 0,
    trace: true,
  }
}

// ============================================================================
// Position Helpers
// ============================================================================

export function getPosition(state: LexerState): Position {
  return {
    offset: state.offset,
    line: state.line,
    column: state.column,
  }
}

export function advance(state: LexerState, count: number = 1): void {
  for (let i = 0; i < count && state.offset < state.input.length; i++) {
    if (state.input[state.offset] === '\n') {
      state.line++
      state.column = 1
    } else {
      state.column++
    }
    state.offset++
  }
}

export function peek(state: LexerState, offset: number = 0): string {
  return state.input[state.offset + offset] ?? ''
}

export function peekString(state: LexerState, length: number): string {
  return state.input.slice(state.offset, state.offset + length)
}

export function isAtEnd(state: LexerState): boolean {
  return state.offset >= state.input.length
}

// ============================================================================
// Event Factories
// ============================================================================

/** Build a lexer token trace event; callers gate with `if (state.trace !== false)`. */
export function tokenEvent(rule: string, token: Token, depth: number): ParseEvent<TokenEventData> {
  return {
    type: 'token',
    rule,
    position: token.span.start,
    data: { token },
    timestamp: performance.now(),
    depth,
  }
}

/** Build a lexer error diagnostic event. */
export function errorEvent(
  rule: string,
  position: Position,
  data: ErrorEventData,
  depth: number,
): ParseEvent<ErrorEventData> {
  return {
    type: 'error',
    rule,
    position,
    data,
    timestamp: performance.now(),
    depth,
  }
}
