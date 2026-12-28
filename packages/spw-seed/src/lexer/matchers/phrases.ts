/**
 * Phrase Matcher
 *
 * Matches backtick-delimited phrases: `...`
 * These are the canonical string form in Spw (guillemets normalize to backticks).
 *
 * @spw:portable:seed - No DOM or app-specific imports allowed
 * @spw:lens:syntactic - phrase tokenization operates purely on form
 */

import type { Token, ParseEvent } from '../../types'
import type { LexerState } from '../state'
import { getPosition, advance, peek, isAtEnd, tokenEvent, errorEvent } from '../state'

/**
 * Match backtick phrase: `...` → PHRASE token
 *
 * Supports multiline phrases (used across canon examples). Escaped backticks
 * (\`) are consumed literally; reaching EOF without a closing backtick emits
 * a recoverable lexer error instead of silently succeeding.
 */
export function* matchPhrase(
    state: LexerState,
    depth: number
): Generator<ParseEvent, Token | null, void> {
    if (peek(state) !== '`') return null

    const start = getPosition(state)
    advance(state) // consume opening `

    let value = '`'
    let closed = false

    while (!isAtEnd(state)) {
        const ch = peek(state)

        if (ch === '\\' && peek(state, 1) === '`') {
            // escaped backtick
            value += '\\`'
            advance(state, 2)
            continue
        }

        if (ch === '`') {
            value += '`'
            advance(state)
            closed = true
            break
        }

        value += ch
        advance(state)
    }

    if (!closed) {
        yield errorEvent('phrase', start, {
            message: 'Unterminated backtick phrase',
            expected: ['`'],
            found: 'end of input',
            recoverable: true,
        }, depth)
    }

    const token: Token<'PHRASE'> = {
        type: 'PHRASE',
        value,
        span: { start, end: getPosition(state) },
    }

    if (state.trace !== false) yield tokenEvent('phrase', token, depth)

    return token
}
