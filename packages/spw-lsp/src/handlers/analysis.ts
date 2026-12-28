/**
 * Analysis Handlers — diagnostics + folding ranges
 *
 * Structural analysis of .spw documents: parse errors, broken refs,
 * stale projections, brace physics, runtime diagnostics, and folding.
 */

import { promises as fs } from 'node:fs'
import path from 'node:path'
import {
    analyzeParticleField,
    closesOwed,
    holesByPlace,
    indexTokenBrackets,
    lex,
    parse,
    getSyntaxCatalogEntry,
    scanExperimentalRefs,
    type Token,
} from '@spwashi/spw-seed'
import type {
    LspDiagnostic, LspFoldingRange, DocumentParams,
    HandlerDeps,
} from '../types'
import { commitRefDiagnostics } from './commit-refs'

type StringDelimiter = '"' | "'" | null

function isEscaped(text: string, index: number): boolean {
    let slashCount = 0
    for (let i = index - 1; i >= 0 && text[i] === '\\'; i -= 1) {
        slashCount += 1
    }
    return slashCount % 2 === 1
}

function nextStringDelimiter(
    text: string,
    index: number,
    current: StringDelimiter,
): StringDelimiter {
    const ch = text[index]
    if (current) {
        return ch === current && !isEscaped(text, index) ? null : current
    }
    return ch === '"' || ch === "'" ? ch : null
}

// ── Diagnostics ─────────────────────────────────────────────────

export async function publishDiagnostics(uri: string, deps: HandlerDeps): Promise<void> {
    const doc = deps.serverIndex.getDocument(uri)
    if (!doc) return

    const diagnostics: LspDiagnostic[] = []

    // 1. Lexer & Parse errors + prose-fallback degradation
    const pr = doc.parseResult
    const openPlaces = pr?.success ? holesByPlace(pr.completeness?.holes ?? []) : []
    if (pr) {
        for (const err of pr.errors) {
            const errData = (err.data ?? {}) as { message?: string }
            const line = Math.max(0, err.position.line - 1)
            const col = Math.max(0, err.position.column - 1)
            diagnostics.push({
                range: { start: { line, character: col }, end: { line, character: col + 1 } },
                severity: 1,
                source: 'spw',
                message: errData.message ?? (err.rule ? `${err.rule}: syntax error` : 'syntax error'),
            })
        }

        if (!pr.success && pr.error) {
            const msg = pr.error.message || 'unexpected parse failure'
            const expected = pr.error.expected?.length ? ` (expected: ${pr.error.expected.join(', ')})` : ''
            const found = pr.error.found ? ` (found: ${pr.error.found})` : ''
            const line = pr.errors[0] ? Math.max(0, pr.errors[0].position.line - 1) : 0
            diagnostics.push({
                range: { start: { line, character: 0 }, end: { line, character: 1 } },
                severity: 1,
                source: 'spw',
                message: `${msg}${expected}${found}`,
            })
        }

        if (pr.success && pr.completeness?.proseFallback && doc.text.trim().length > 0) {
            const stopLine = pr.completeness.stop?.position?.line
                ? Math.max(0, pr.completeness.stop.position.line - 1)
                : 0
            const stopCol = pr.completeness.stop?.position?.column
                ? Math.max(0, pr.completeness.stop.position.column - 1)
                : 0
            const stop = pr.completeness.stop
            const stopDetail = stop
                ? `at ${stop.value || stop.found}${stop.unclosed ? ` (unclosed ${stop.unclosed.value})` : ''}`
                : ''
            diagnostics.push({
                range: { start: { line: stopLine, character: stopCol }, end: { line: stopLine, character: stopCol + 1 } },
                severity: 2,
                source: 'spw',
                message: stopDetail
                    ? `surface degraded to prose ${stopDetail}`
                    : 'surface degraded to prose fallback',
            })
        }

        // A bracket with no close of its own reads as a hole: the structure
        // stands, and the writer sees the bracket and where its close is owed.
        for (const place of openPlaces) {
            const inner = place[place.length - 1]!
            const line = Math.max(0, inner.open.position.line - 1)
            const character = Math.max(0, inner.open.position.column - 1)
            const named = inner.head ? `${inner.head}${inner.open.value}` : inner.open.value
            const where = inner.met ? `at the ${inner.met} on line ${inner.at.line}` : 'at the end of the surface'
            diagnostics.push({
                range: { start: { line, character }, end: { line, character: character + inner.open.value.length } },
                severity: 2,
                source: 'spw',
                message: `${named} is still open ${where}; read as a hole owed ${closesOwed(place)}`,
            })
        }

        // 1a. Particle silence hazards (duplicate anchors, unbound trailing runs, digit-led particles)
        const particleField = analyzeParticleField(doc.text, { uri: doc.filePath, parsed: pr })
        for (const hazard of particleField.hazards) {
            if (hazard.kind === 'unpaired_focus') continue // free #!focus is legal in headers/streams
            const line = Math.max(0, hazard.line - 1)
            const col = Math.max(0, hazard.column - 1)
            diagnostics.push({
                range: { start: { line, character: col }, end: { line, character: col + hazard.raw.length } },
                severity: hazard.kind === 'duplicate_anchor' ? 2 : 4,
                source: 'spw-particle',
                message: hazard.detail,
            })
        }
    }

    // 1b. Unknown experimental catalog citations (=exp[ id: … ])
    {
        const source = doc.text
        const scan = scanExperimentalRefs(source)
        for (const ref of scan.expRefs) {
            if (getSyntaxCatalogEntry(ref.id)) continue
            const idx = typeof ref.offset === 'number' ? ref.offset : source.indexOf(ref.id)
            let line = 0
            let character = 0
            if (idx >= 0) {
                const before = source.slice(0, idx)
                line = before.split('\n').length - 1
                character = before.length - (before.lastIndexOf('\n') + 1)
            }
            const len = typeof ref.length === 'number' ? ref.length : ref.id.length
            diagnostics.push({
                range: {
                    start: { line, character },
                    end: { line, character: character + len },
                },
                severity: 3, // Information — prepare for catalog literacy, not hard fail
                source: 'spw-exp',
                message: `unknown experimental id "${ref.id}" — not in SYNTAX_CATALOG (add to packages/spw-seed/src/experimental/)`,
            })
        }

        // Soft chip when author marks regional Spw.o (not a core DialectId yet)
        if (/@dialect\s*:\s*Spw\.o\b|#:\s*dialect\b[^\n]*Spw\.o\b/.test(source)) {
            diagnostics.push({
                range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
                severity: 4, // Hint
                source: 'spw-dialect',
                message: 'Regional dialect Spw.o — channel experimental|ocean only until graduated',
            })
        }
    }

    // 2. Broken refs
    const refSeverity = deps.config.diagnostics.unresolvedRefs
    if (refSeverity !== 'off') {
        const severityMap: Record<string, number> = { error: 1, warning: 2, hint: 4 }
        const severity = severityMap[refSeverity ?? 'warning'] ?? 2
        const docPath = doc.filePath
        const source = doc.text
        for (const hit of doc.selectorHits) {
            const resolved = await deps.resolveReferencePath(hit, source, docPath, { allowDirectory: true })
            if (resolved) continue

            const target = hit.kind === 'pathRef' ? hit.target : `@${hit.root}/${hit.target}`
            // A recovered hit was read from text the parser could not structure — say so.
            const provenance = hit.recovered ? ' (recovered from text the parser could not structure)' : ''
            diagnostics.push({
                range: {
                    start: { line: hit.span.startLine, character: hit.span.startCharacter },
                    end: { line: hit.span.endLine, character: hit.span.endCharacter },
                },
                severity,
                source: 'spw',
                message: `unresolved reference: ${target}${provenance}`,
            })
        }
    }

    // 2b. Commit refs in a plan file that name no commit in the repository
    diagnostics.push(...await commitRefDiagnostics(doc.text, doc.filePath, deps.workspaceRoot))

    // 3. Stale projections
    if (deps.config.diagnostics.staleProjections) {
        const docPath2 = doc.filePath
        const projections = deps.serverIndex.getProjectionsFromSpecOwner(docPath2)
        for (const proj of projections) {
            const genPath = path.resolve(deps.workspaceRoot, proj.root.replace(/^\.\//, '').replace(/\/$/, ''))
            try {
                const specStat = await fs.stat(docPath2)
                const genStat = await fs.stat(genPath)
                if (specStat.mtimeMs > genStat.mtimeMs) {
                    diagnostics.push({
                        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
                        severity: 3,
                        source: 'spw',
                        message: `projection "${proj.name}" may be stale (spec changed since last generation)`,
                    })
                }
            } catch {
                // generated file doesn't exist — that's ok
            }
        }
    }

    // 4. Brace physics — unmatched braces + depth budget
    {
        const braceStack: Array<{ line: number; character: number; offset: number }> = []
        let maxDepth = 0
        let maxDepthLine = -1

        // Counted from the token stream rather than by re-scanning characters.
        // A hand-rolled scan has to re-derive where strings and comments begin,
        // and a brace inside one is indistinguishable from a real one: this
        // file's prose holds twelve such braces, one of them unpaired, which
        // read as an unclosed body in a document the parser accepts cleanly.
        const { tokens } = doc.parseResult ?? parse(doc.text, { eventPolicy: 'none', path: doc.filePath })
        for (const token of tokens) {
            const at = {
                line: Math.max(0, token.span.start.line - 1),
                character: Math.max(0, token.span.start.column - 1),
            }

            if (token.type === 'CONTAINER_OPEN' && token.kind === '{') {
                braceStack.push({ ...at, offset: token.span.start.offset })
                if (braceStack.length > maxDepth) {
                    maxDepth = braceStack.length
                    maxDepthLine = at.line
                }
            } else if (token.type === 'CONTAINER_CLOSE' && token.kind === '}') {
                if (braceStack.length === 0) {
                    diagnostics.push({
                        range: { start: at, end: { line: at.line, character: at.character + 1 } },
                        severity: 2,
                        source: 'spw-physics',
                        message: 'Unmatched closing brace — no corresponding opening brace.',
                    })
                } else {
                    braceStack.pop()
                }
            }
        }

        // Report unclosed braces (innermost first), but not one the hole
        // report above already names.
        const named = new Set(openPlaces.map(place => place[place.length - 1]!.open.position.offset))
        for (const open of braceStack.reverse()) {
            if (named.has(open.offset)) continue
            diagnostics.push({
                range: { start: { line: open.line, character: open.character }, end: { line: open.line, character: open.character + 1 } },
                severity: 2,
                source: 'spw-physics',
                message: 'Unclosed brace — no matching closing brace found.',
            })
        }

        if (maxDepth >= 5 && maxDepthLine >= 0) {
            diagnostics.push({
                range: { start: { line: maxDepthLine, character: 0 }, end: { line: maxDepthLine, character: 1 } },
                severity: 4,
                source: 'spw-physics',
                message: `Nesting depth ${maxDepth} exceeds budget (4). Consider extracting a named sub-frame.`,
            })
        }
    }

    // 5. Brace physics — valence composition
    {
        const text = doc.text
        const frameRe = /\^(?:\["([^"]+)"\]|"([^"]+)"|'([^']+)')\s*\{/g
        let frameMatch: RegExpExecArray | null
        while ((frameMatch = frameRe.exec(text)) !== null) {
            const frameName = frameMatch[1] || frameMatch[2] || frameMatch[3]
            const braceStart = text.indexOf('{', frameMatch.index + frameMatch[0].length - 1)
            if (braceStart < 0) continue

            let depth = 1
            let blockEnd = braceStart + 1
            let stringDelimiter: StringDelimiter = null
            let inLineComment = false
            for (; blockEnd < text.length && depth > 0; blockEnd++) {
                const ch = text[blockEnd]
                if (inLineComment) {
                    if (ch === '\n') inLineComment = false
                    continue
                }
                const nextDelimiter = nextStringDelimiter(text, blockEnd, stringDelimiter)
                if (nextDelimiter !== stringDelimiter) {
                    stringDelimiter = nextDelimiter
                    continue
                }
                if (stringDelimiter) continue
                if (ch === '/' && text[blockEnd + 1] === '/') {
                    inLineComment = true
                    blockEnd += 1
                    continue
                }
                if (ch === '{') depth++
                else if (ch === '}') depth--
            }

            const block = text.slice(braceStart, blockEnd)
            const hasBoon = /!boon\b/.test(block)
            const hasBane = /!bane\b/.test(block)

            if (hasBoon && hasBane) {
                const lineNo = text.slice(0, frameMatch.index).split('\n').length - 1
                diagnostics.push({
                    range: { start: { line: lineNo, character: 0 }, end: { line: lineNo, character: frameMatch[0].length } },
                    severity: 4,
                    source: 'spw-physics',
                    message: `Frame "${frameName}" holds mixed valence (!boon + !bane) — intentional tension?`,
                })
            }
        }
    }

    // 6. Runtime diagnostics
    try {
        const trial = deps.trialRunSpw(doc.text, uri)
        if (!trial.success && trial.issues) {
            for (const issue of trial.issues) {
                if (issue.stage === 'parse') continue
                diagnostics.push({
                    range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
                    severity: 4,
                    source: `spw-runtime:${issue.stage}`,
                    message: issue.message,
                })
            }
        }
    } catch {
        // Runtime trial failed — don't break diagnostics
    }

    deps.sendNotification('textDocument/publishDiagnostics', { uri, diagnostics })
}

// ── Folding Ranges ──────────────────────────────────────────────

export function foldingRanges(params: DocumentParams, deps: HandlerDeps): LspFoldingRange[] {
    const uri = params?.textDocument?.uri
    if (!uri) return []

    const doc = deps.serverIndex.getDocument(uri)
    if (!doc) return []

    const tokens: readonly Token[] =
        doc.parseResult && !doc.parseResult.dialectPreprocessed
            ? doc.parseResult.tokens
            : lex(doc.text, { eventPolicy: 'none' }).tokens

    const ranges: LspFoldingRange[] = []
    const seen = new Set<string>()
    const addRange = (startLine: number, endLine: number, kind?: 'comment' | 'region') => {
        if (endLine <= startLine) return
        const key = `${startLine}:${endLine}:${kind ?? ''}`
        if (seen.has(key)) return
        seen.add(key)
        ranges.push(kind ? { startLine, endLine, kind } : { startLine, endLine })
    }

    // Lexer-backed matched bracket folding ({}, [], (), <>): ignores braces inside
    // strings, backticks, comments, and URLs.
    const brackets = indexTokenBrackets(tokens)
    for (const [openIdx, closeIdx] of brackets.pairs) {
        const open = tokens[openIdx]
        const close = tokens[closeIdx]
        if (!open || !close) continue
        const startLine = open.span.start.line - 1
        const endLine = close.span.start.line - 1
        addRange(startLine, endLine)
    }

    // Comment folding: multiline /* ... */ blocks plus consecutive single-line
    // comment runs (# ... or // ...).
    const codeLines = new Set<number>()
    const singleLineCommentLines: Array<{ line: number; style: '#' | '//' }> = []
    for (const token of tokens) {
        if (token.type === 'WHITESPACE' || token.type === 'EOF') continue
        if (token.type === 'COMMENT') {
            const startLine = token.span.start.line - 1
            const endLine = token.span.end.line - 1
            if (endLine > startLine) {
                addRange(startLine, endLine, 'comment')
            } else {
                const style = token.value.startsWith('//') ? '//' : '#'
                singleLineCommentLines.push({ line: startLine, style })
            }
        } else {
            for (let l = token.span.start.line - 1; l <= token.span.end.line - 1; l += 1) {
                codeLines.add(l)
            }
        }
    }

    const lines = doc.text.split('\n')
    // Also detect /* ... */ block comments if the lexer surfaced them as non-COMMENT tokens.
    for (let i = 0; i < lines.length; i += 1) {
        if (lines[i]!.trimStart().startsWith('/*')) {
            for (let j = i + 1; j < lines.length; j += 1) {
                if (lines[j]!.includes('*/')) {
                    addRange(i, j, 'comment')
                    i = j
                    break
                }
            }
        }
    }

    let runStart = -1
    let runEnd = -1
    let runStyle: '#' | '//' | null = null
    for (const entry of singleLineCommentLines) {
        if (codeLines.has(entry.line)) continue
        if (runStart >= 0 && entry.style === runStyle && entry.line === runEnd + 1) {
            runEnd = entry.line
        } else {
            if (runStart >= 0 && runEnd > runStart) addRange(runStart, runEnd, 'comment')
            runStart = entry.line
            runEnd = entry.line
            runStyle = entry.style
        }
    }
    if (runStart >= 0 && runEnd > runStart) addRange(runStart, runEnd, 'comment')

    return ranges.sort((a, b) => a.startLine - b.startLine || a.endLine - b.endLine)
}
