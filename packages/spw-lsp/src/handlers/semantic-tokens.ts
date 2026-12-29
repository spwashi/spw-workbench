/**
 * Semantic Tokens Handler
 *
 * Provides textDocument/semanticTokens/full for .spw files.
 * Ported from the extension-side semantic-tokens.ts provider, now with
 * LSP server context (ServerIndex) available for richer classification.
 *
 * Token types (indices match TOKEN_TYPES order declared in capabilities):
 *   0  operator    — braces, &, <<>>, <>, generic operators
 *   1  type        — #-annotations, type-like constructs
 *   2  variable    — @-roots, $, navigable path refs (~"…", ~<path>, @root/path)
 *   3  property    — ~#traits, ~#name( apposition heads, =-config, =exp[
 *   4  function    — !-actions, !charge, ?-probes, #!intent
 *   5  string      — quoted strings, apposition bodies
 *   6  keyword     — ^-framing, *, %, $%[, @dialect, ##>-anchors
 *   7  comment     — //-comments
 *   8  number      — numerics, times, fractions
 *   9  commitRef   — a landed commit's hash in a plan file, .[name](hash)
 *  10  hashlike    — any other standalone hash-shaped run, whether or not git knows it
 *
 * Token modifiers (bit flags, matching MODIFIERS order):
 *   0  declaration   — frame/anchor, brace open, =exp, ^seed
 *   1  definition    — path units, dialect marks, <<>>, <>
 *   2  readonly      — =-config, bare * crystallize
 *   3  deprecated    — (unused)
 *   4  modification  — !-action / !charge
 *   5  async         — ?-probe, stream digraphs
 *
 * Path navigation ergonomics: full path spans are emitted as a single
 * variable+definition token so editors can underline/jump the whole unit.
 */

import type { DocumentParams, HandlerDeps } from '../types'
import { lex, type ParseOutput, type RevisionIdForm } from '@spwashi/spw-seed'
import { COMMIT_REF_STRATEGY, allCommitRefsIn, type CommitRef } from './commit-ref-forms'

// ── Token type / modifier indices ──────────────────────────────

const TT = {
    operator: 0,
    type:     1,
    variable: 2,
    property: 3,
    function: 4,
    string:   5,
    keyword:  6,
    comment:  7,
    number:   8,
    commitRef: 9,
    hashlike: 10,
} as const

const TM = {
    declaration: 1 << 0,
    definition:  1 << 1,
    readonly:    1 << 2,
    // deprecated: 1 << 3  — intentionally omitted
    modification: 1 << 4,
    async:        1 << 5,
} as const

/** Angle-bracket body that should paint/jump as a path (mirrors spw-selector). */
function isAnglePathLike(inner: string): boolean {
    const s = inner.trim()
    if (!s) return false
    if (/[#*{}()[\]|]/.test(s)) return false
    if (s.includes('/')) return true
    if (s.startsWith('.')) return true
    if (/\.(spw|ts|tsx|js|mjs|cjs|md|json)$/i.test(s)) return true
    return false
}

/**
 * `~#name(` (name optional, as the apposition matcher allows) with a body that
 * balances on this line. Returns the `~#name` length and the body length, or
 * null when the paren never closes — that falls through to the trait painter.
 */
function appositionAt(rest: string): { head: number; body: number } | null {
    const open = rest.match(/^~#[a-zA-Z0-9_-]*\(/)
    if (!open) return null
    const head = open[0].length - 1
    let depth = 0
    for (let i = head; i < rest.length; i++) {
        if (rest[i] === '(') depth++
        else if (rest[i] === ')' && --depth === 0) return { head, body: i - head - 1 }
    }
    return null
}

/**
 * Bracket material — `{` `[` `(` and their closers — paints as operator. An
 * opener carries `declaration` because it starts a shape; a closer carries
 * none. An apposition's parens are the same material and paint the same way.
 */
function bracketModifiers(ch: string): number {
    return ch === '{' || ch === '[' || ch === '(' ? TM.declaration : 0
}

// ── Result type ─────────────────────────────────────────────────

export interface LspSemanticTokens {
    data: number[]
}

// ── Legend (exported for capability declaration) ────────────────

export const SEMANTIC_TOKENS_LEGEND = {
    tokenTypes: ['operator', 'type', 'variable', 'property', 'function', 'string', 'keyword', 'comment', 'number', 'commitRef', 'hashlike'],
    tokenModifiers: ['declaration', 'definition', 'readonly', 'deprecated', 'modification', 'async'],
}

// ── Handler ─────────────────────────────────────────────────────

export function semanticTokens(params: DocumentParams, deps: HandlerDeps): LspSemanticTokens {
    const uri = params?.textDocument?.uri
    if (!uri) return { data: [] }

    const doc = deps.serverIndex.getDocument(uri)
    const text = doc?.text ?? null
    if (text === null) return { data: [] }

    return { data: encodeTokens(roleTokens(text, doc?.filePath, deps.revisionIdForms, doc?.parseResult)) }
}

/**
 * The role stream: every token of a file at its absolute position, with commit
 * refs overlaid. Text in, tokens out, with no server state, so the parser
 * release ships the same roles the editor paints.
 */
export function roleTokens(text: string, filePath?: string | null, idForms?: readonly RevisionIdForm[], parsed?: ParseOutput | null): AbsoluteToken[] {
    const lines = text.split('\n')
    // Dialect preprocessing can strip comments and fold lines. Only reuse
    // indexed spans when they still address the editor's original text.
    const spans = parsed && !parsed.dialectPreprocessed
        ? parsed.tokens
        : lex(text, { eventPolicy: 'none' }).tokens
    const prose = spans.filter(t => t.type === 'TEXT')
    let nextProse = 0
    let cursor = 0
    let lineStart = 0
    /** Tokens at absolute positions; commit refs overlay them before encoding. */
    const tokens: AbsoluteToken[] = []

    function push(line: number, char: number, length: number, tokenType: number, tokenModifiers: number): void {
        if (length <= 0) return
        tokens.push({ line, char, length, type: tokenType, modifiers: tokenModifiers })
    }

    let openQuote: '"' | '`' | null = null

    for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
        if (lineIndex) lineStart += lines[lineIndex - 1].length + 1
        const lineText = lines[lineIndex].replace(/\r$/, '')
        let col = 0

        // Continue an open multiline string/backtick from a previous line.
        if (openQuote === '"' && /^\s*(?:#(?:\s|$)|\/\/)/.test(lineText)) openQuote = null
        if (openQuote !== null) {
            let end = -1
            for (let i = 0; i < lineText.length; i++) {
                if (lineText[i] === '\\') { i++; continue }
                if (lineText[i] === openQuote) { end = i + 1; break }
            }
            if (end === -1) {
                push(lineIndex, 0, lineText.length, TT.string, 0)
                continue
            }
            push(lineIndex, 0, end, TT.string, 0)
            col = end
            openQuote = null
        }

        while (col < lineText.length) {
            const ch = lineText[col]

            // Whitespace
            if (/\s/.test(ch)) { col++; continue }

            const offset = lineStart + col
            while (cursor < spans.length && spans[cursor].span.end.offset <= offset) cursor++
            const span = spans[cursor]
            const atStart = span?.span.start.offset === offset

            // Stream prose includes the stamp and any stray quotes. Figures in
            // between TEXT spans still take their ordinary roles.
            while (nextProse < prose.length && prose[nextProse].span.end.offset <= offset) nextProse++
            const boundary = prose[nextProse]?.span
            if (boundary && boundary.start.offset <= offset) {
                col = boundary.end.offset - lineStart
                continue
            }
            // A link matcher must not eat punctuation from the following prose.
            const rest = lineText.slice(col, boundary && boundary.start.offset - lineStart)
            if (atStart && (span.type === 'COMMENT' || (span.type === 'STRING' && span.kind === 'url'))) {
                const length = Math.min(lineText.length - col, span.value.length)
                push(lineIndex, col, length, span.type === 'COMMENT' ? TT.comment : TT.string, 0)
                col += length
                continue
            }

            // @bc:<hex> bytecode cite pointer (variable + readonly)
            const bcPointer = rest.match(/^@bc:[0-9a-fA-F]{6,64}\b/)
            if (bcPointer) {
                push(lineIndex, col, bcPointer[0].length, TT.variable, TM.readonly)
                col += bcPointer[0].length
                continue
            }

            // @dialect:Spw.x / @profile:Spw.x — dialect product surface (keyword + definition)
            const dialectMark = rest.match(/^@(?:dialect|profile)\s*:\s*Spw\.[blmxqfpt]\b/i)
            if (dialectMark) {
                push(lineIndex, col, dialectMark[0].length, TT.keyword, TM.definition)
                col += dialectMark[0].length
                continue
            }

            // =exp[ id: …  — experimental catalog citation (property + declaration)
            const expMatch = rest.match(/^=\s*exp\s*\[/)
            if (expMatch) {
                push(lineIndex, col, expMatch[0].length, TT.property, TM.declaration)
                col += expMatch[0].length
                continue
            }

            // $%[ — measure bundle open (keyword + definition)
            if (rest.startsWith('$%[')) {
                push(lineIndex, col, 3, TT.keyword, TM.definition)
                col += 3
                continue
            }

            // << or >> stream / schedule brackets (operator + async for flow)
            if (rest.startsWith('<<') || rest.startsWith('>>')) {
                push(lineIndex, col, 2, TT.operator, TM.async)
                col += 2
                continue
            }

            if (atStart && span.type === 'MODIFIER') {
                push(lineIndex, col, span.value.length, TT.keyword, TM.modification)
                col += span.value.length
                continue
            }

            // !boon !bane !bone !bonk !honk — charged action (function + modification)
            const chargeMatch = rest.match(/^!(?:boon|bane|bone|bonk|honk)\b(?!-\w)/)
            if (chargeMatch) {
                push(lineIndex, col, chargeMatch[0].length, TT.function, TM.modification)
                col += chargeMatch[0].length
                continue
            }

            // ^seed[ — framing declaration
            if (rest.startsWith('^seed[')) {
                push(lineIndex, col, 6, TT.keyword, TM.declaration)
                col += 6
                continue
            }

            // ##>anchor — prompt root anchor (keyword + declaration)
            const promptAnchorMatch = rest.match(/^##>[a-zA-Z_][a-zA-Z0-9_-]*/)
            if (promptAnchorMatch) {
                push(lineIndex, col, promptAnchorMatch[0].length, TT.keyword, TM.declaration)
                col += promptAnchorMatch[0].length
                continue
            }

            // ~#name(reading) / ~#(reading) — apposition. The body is prose taken raw
            // to the balancing paren, so it paints as one string: an apostrophe,
            // a digit or a % inside it is not code.
            const apposition = appositionAt(rest)
            if (apposition) {
                const bodyStart = col + apposition.head + 1
                push(lineIndex, col, apposition.head, TT.property, TM.declaration)
                push(lineIndex, bodyStart - 1, 1, TT.operator, bracketModifiers('('))
                push(lineIndex, bodyStart, apposition.body, TT.string, 0)
                push(lineIndex, bodyStart + apposition.body, 1, TT.operator, bracketModifiers(')'))
                col += apposition.head + apposition.body + 2
                continue
            }

            // ~#trait — concise trait annotation
            const traitMatch = rest.match(/^~#[a-zA-Z_][a-zA-Z0-9_-]*/)
            if (traitMatch) {
                push(lineIndex, col, traitMatch[0].length, TT.property, TM.declaration)
                col += traitMatch[0].length
                continue
            }

            // Navigable path units — full span for click/jump ergonomics
            // ~"path", ~<label>"path"
            const quotedPathMatch = rest.match(/^~\s*(?:<[^>\n"]+>\s*)?"([^"\n]*)"/)
            if (quotedPathMatch) {
                push(lineIndex, col, quotedPathMatch[0].length, TT.variable, TM.definition)
                col += quotedPathMatch[0].length
                continue
            }
            // ~<.spw/foo.spw>, ~<./index.spw> (angle path, no trailing quote)
            const anglePathMatch = rest.match(/^~\s*<([^>\n"]+)>(?!\s*")/)
            if (anglePathMatch && isAnglePathLike(anglePathMatch[1] ?? '')) {
                push(lineIndex, col, anglePathMatch[0].length, TT.variable, TM.definition)
                col += anglePathMatch[0].length
                continue
            }
            // @root/path or @root#anchor citation
            const rootPathMatch = rest.match(/^@[A-Za-z_][A-Za-z0-9_-]*(?:\/[A-Za-z0-9_.\-/*#]+|#[A-Za-z_][A-Za-z0-9_-]*)/)
            if (rootPathMatch) {
                let len = rootPathMatch[0].length
                // Trim postfix envelope * that is not a /* wildcard
                if (rootPathMatch[0].endsWith('*') && !rootPathMatch[0].endsWith('/*')) {
                    len -= 1
                }
                push(lineIndex, col, len, TT.variable, TM.definition)
                col += len
                continue
            }

            // #:lens — conceptual axis (type + definition)
            const lensMatch = rest.match(/^#:[a-zA-Z_][a-zA-Z0-9_-]*/)
            if (lensMatch) {
                push(lineIndex, col, lensMatch[0].length, TT.type, TM.definition)
                col += lensMatch[0].length
                continue
            }

            // #!focus — action/value orientation (function + modification)
            const intentMatch = rest.match(/^#![a-zA-Z_][a-zA-Z0-9_-]*/)
            if (intentMatch) {
                push(lineIndex, col, intentMatch[0].length, TT.function, TM.modification)
                col += intentMatch[0].length
                continue
            }

            // #>anchor — navigation landmark (keyword + declaration)
            const singleAnchorMatch = rest.match(/^#>[a-zA-Z_][a-zA-Z0-9_-]*/)
            if (singleAnchorMatch) {
                push(lineIndex, col, singleAnchorMatch[0].length, TT.keyword, TM.declaration)
                col += singleAnchorMatch[0].length
                continue
            }

            // #topic — concept label (type); a digit-led name with a letter (#8800ff, #3d)
            // is one label as well, like #ff8800, while an all-digit #42 is left alone
            const topicMatch = rest.match(/^#(?:[a-zA-Z_][a-zA-Z0-9_]*|\d[0-9A-Za-z_]*[A-Za-z_][0-9A-Za-z_]*)/)
            if (topicMatch) {
                push(lineIndex, col, topicMatch[0].length, TT.type, 0)
                col += topicMatch[0].length
                continue
            }

            // A word is one unit, as the lexer reads it: digits inside a name are
            // part of the name (q_2026_09_30, p10, v1), not numbers painted in it.
            if (/[A-Za-z_]/.test(ch)) {
                col += rest.match(/^[A-Za-z_][A-Za-z0-9_]*/)![0].length
                continue
            }

            // Keep the seed's signs, digit groups, exponents and units intact.
            // Times, fractions and percent suffixes read as one quantity here.
            if (atStart && span.type === 'NUMBER' && !/[\w]/.test(rest[span.value.length] ?? '')) {
                const suffix = rest.slice(span.value.length).match(/^(?:[:/]\d+)?%?/)
                const length = span.value.length + (suffix?.[0].length ?? 0)
                push(lineIndex, col, length, TT.number, 0)
                col += length
                continue
            }
            if (atStart && span.type === 'CONNECTOR' && (span.value === '-' || span.value === '..' || span.value === '||')) {
                push(lineIndex, col, span.value.length, TT.operator, 0)
                col += span.value.length
                continue
            }

            // A digit-led run with letters is one token too: a number with a
            // suffix (16px, 20s, 2026q4, 0xff, 03b1fe), unless an underscore
            // makes it a name (3d_claymorphism_vibrant, 0_0_24_24). A hash-shaped
            // run is overlaid as hashlike afterwards.
            const alnumMatch = rest.match(/^\d[0-9A-Za-z_]*[A-Za-z_][0-9A-Za-z_]*/)
            if (alnumMatch) {
                if (!alnumMatch[0].includes('_')) push(lineIndex, col, alnumMatch[0].length, TT.number, 0)
                col += alnumMatch[0].length
                continue
            }

            // numbers, times, fractions, numeric percentages (0.1%, 100%)
            const numMatch = rest.match(/^\d+(?::\d+|\/\d+|\.\d+)?%?/)
            if (numMatch) {
                push(lineIndex, col, numMatch[0].length, TT.number, 0)
                col += numMatch[0].length
                continue
            }

            // Connectors: <->, ~>, ->, =>
            if (rest.startsWith('<->')) {
                push(lineIndex, col, 3, TT.operator, TM.definition)
                col += 3
                continue
            }
            if (rest.startsWith('~>') || rest.startsWith('->') || rest.startsWith('=>')) {
                push(lineIndex, col, 2, TT.operator, TM.definition)
                col += 2
                continue
            }

            // [*] wildcard
            if (rest.startsWith('[*]')) {
                push(lineIndex, col, 3, TT.keyword, TM.definition)
                col += 3
                continue
            }

            // ^-framing (keyword, declaration)
            if (ch === '^') {
                push(lineIndex, col, 1, TT.keyword, TM.declaration)
                col++
                continue
            }

            // !-action (function, modification)
            if (ch === '!') {
                push(lineIndex, col, 1, TT.function, TM.modification)
                col++
                continue
            }

            // ?-probe (function, async)
            if (ch === '?') {
                push(lineIndex, col, 1, TT.function, TM.async)
                col++
                continue
            }

            // ~-potential (variable — no deprecated modifier)
            if (ch === '~') {
                push(lineIndex, col, 1, TT.variable, 0)
                col++
                continue
            }

            // =-config/constraint (property, readonly)
            if (ch === '=') {
                push(lineIndex, col, 1, TT.property, TM.readonly)
                col++
                continue
            }

            // %-measure (keyword)
            if (ch === '%') {
                push(lineIndex, col, 1, TT.keyword, 0)
                col++
                continue
            }

            // *-variant then bare * crystallize
            if (ch === '*') {
                const mod = /[a-zA-Z_]/.test(rest[1] ?? '') ? 0 : TM.readonly
                push(lineIndex, col, 1, TT.keyword, mod)
                col++
                continue
            }

            // &[ confluence-select then bare &
            if (ch === '&') {
                if (rest.startsWith('&[')) {
                    push(lineIndex, col, 2, TT.operator, TM.definition)
                    col += 2
                    continue
                }
                push(lineIndex, col, 1, TT.operator, TM.definition)
                col++
                continue
            }

            // $-substrate (variable)
            if (ch === '$') {
                push(lineIndex, col, 1, TT.variable, 0)
                col++
                continue
            }

            // <> couple digraph before bare <
            if (rest.startsWith('<>')) {
                push(lineIndex, col, 2, TT.operator, TM.definition)
                col += 2
                continue
            }

            // Brace material — pair open/close as operator (shape literacy)
            if (ch === '{' || ch === '}' || ch === '[' || ch === ']' || ch === '(' || ch === ')') {
                push(lineIndex, col, 1, TT.operator, bracketModifiers(ch))
                col++
                continue
            }

            // +-list prefix (operator)
            if (ch === '+') {
                push(lineIndex, col, 1, TT.operator, 0)
                col++
                continue
            }

            // @root bare name (not @root/path — handled above; supports hyphens like @root/path)
            if (ch === '@') {
                const refMatch = rest.match(/^@[a-zA-Z_][a-zA-Z0-9_-]*/)
                if (refMatch) {
                    push(lineIndex, col, refMatch[0].length, TT.variable, 0)
                    col += refMatch[0].length
                    continue
                }
                push(lineIndex, col, 1, TT.variable, 0)
                col++
                continue
            }

            // remaining: .
            if (ch === '.') {
                push(lineIndex, col, 1, TT.operator, 0)
                col++
                continue
            }

            // angle leftovers < >
            if (ch === '<' || ch === '>') {
                push(lineIndex, col, 1, TT.operator, TM.definition)
                col++
                continue
            }

            // double-quoted strings (single or multiline)
            if (ch === '"') {
                const strMatch = rest.match(/^"([^"\\]|\\.)*"/)
                if (strMatch) {
                    push(lineIndex, col, strMatch[0].length, TT.string, 0)
                    col += strMatch[0].length
                    continue
                }
                push(lineIndex, col, lineText.length - col, TT.string, 0)
                openQuote = '"'
                break
            }

            // single-quoted strings
            if (ch === "'" && !/\w/.test(lineText[col - 1] ?? '')) {
                const strMatch = rest.match(/^'([^'\\]|\\.)*'/)
                if (strMatch) {
                    push(lineIndex, col, strMatch[0].length, TT.string, 0)
                    col += strMatch[0].length
                    continue
                }
            }

            // backtick strings (single or multiline)
            if (ch === '`') {
                const strMatch = rest.match(/^`([^`\\]|\\.)*`/)
                if (strMatch) {
                    push(lineIndex, col, strMatch[0].length, TT.string, 0)
                    col += strMatch[0].length
                    continue
                }
                push(lineIndex, col, lineText.length - col, TT.string, 0)
                openQuote = '`'
                break
            }

            col++
        }
    }

    return overlayCommitRefs(tokens, text, filePath ?? undefined, idForms)
}

// ── Commit refs and encoding ────────────────────────────────────

/** A token at its line and character, before LSP relative encoding. */
export interface AbsoluteToken {
    line: number
    char: number
    length: number
    type: number
    modifiers: number
}

/**
 * Every hash the strategy reads is one token: a landed ref a commitRef, any
 * other hash-shaped run a hashlike. The scanner reads a hash in pieces (a
 * number, then letters), and a cited hash can sit inside a string or comment;
 * a token the hash overlaps is cut around it, so what surrounds it keeps its
 * own role.
 */
function overlayCommitRefs(tokens: AbsoluteToken[], text: string, filePath: string | undefined, idForms?: readonly RevisionIdForm[]): AbsoluteToken[] {
    const refs = allCommitRefsIn(text, filePath, idForms)
    if (refs.length === 0) return tokens
    const byLine = new Map<number, CommitRef[]>()
    for (const ref of refs) {
        const line = byLine.get(ref.range.start.line)
        if (line) line.push(ref)
        else byLine.set(ref.range.start.line, [ref])
    }
    const overlaid: AbsoluteToken[] = []
    for (const token of tokens) {
        const lineRefs = byLine.get(token.line)
        if (!lineRefs) {
            overlaid.push(token)
            continue
        }
        let pieces = [{ start: token.char, end: token.char + token.length }]
        for (const ref of lineRefs) {
            const cutStart = ref.range.start.character
            const cutEnd = ref.range.end.character
            pieces = pieces.flatMap((piece) => piece.end <= cutStart || cutEnd <= piece.start
                ? [piece]
                : [
                    ...(piece.start < cutStart ? [{ start: piece.start, end: cutStart }] : []),
                    ...(cutEnd < piece.end ? [{ start: cutEnd, end: piece.end }] : []),
                ])
        }
        for (const piece of pieces) overlaid.push({ ...token, char: piece.start, length: piece.end - piece.start })
    }
    for (const ref of refs) {
        overlaid.push({
            line: ref.range.start.line,
            char: ref.range.start.character,
            length: ref.range.end.character - ref.range.start.character,
            type: TT[COMMIT_REF_STRATEGY[ref.source].token],
            modifiers: 0,
        })
    }
    return overlaid.sort((a, b) => a.line - b.line || a.char - b.char)
}

/** LSP relative encoding: each token's line and start are deltas from the one before. */
function encodeTokens(tokens: AbsoluteToken[]): number[] {
    const data: number[] = []
    let prevLine = 0
    let prevChar = 0
    for (const token of tokens) {
        const deltaLine = token.line - prevLine
        const deltaChar = deltaLine === 0 ? token.char - prevChar : token.char
        data.push(deltaLine, deltaChar, token.length, token.type, token.modifiers)
        prevLine = token.line
        prevChar = token.char
    }
    return data
}
