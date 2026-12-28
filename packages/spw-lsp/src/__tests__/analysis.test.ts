/**
 * Analysis Handlers — Tests
 *
 * Verifies diagnostic generation (brace physics, broken refs) and folding ranges.
 */

import { describe, it, expect, vi } from 'vitest'
import { parse } from '@spwashi/spw-seed'
import { publishDiagnostics, foldingRanges } from '../handlers/analysis'
import type { HandlerDeps, LspDiagnostic } from '../types'

// ── Helpers ────────────────────────────────────────────────────

function makeDeps(overrides: Partial<HandlerDeps> & { text?: string; filePath?: string } = {}): HandlerDeps & { diagnostics: LspDiagnostic[] } {
  const text = overrides.text ?? ''
  const filePath = overrides.filePath ?? '/workspace/test.spw'
  const diagnostics: LspDiagnostic[] = []
  return {
    diagnostics,
    serverIndex: {
      getDocument: () => ({ text, filePath, selectorHits: [], parseResult: null }),
      annotationsForFile: () => [],
      getProjectionsFromSpecOwner: () => [],
    },
    config: {
      inlayHints: { paths: true, annotations: true, frames: true },
      diagnostics: { unresolvedRefs: 'off', staleProjections: false },
      roots: {},
      workspace: { exclude: [] },
      formatOnSave: false,
    },
    workspaceRoot: '/workspace',
    pathFromUri: (uri: string) => uri.replace('file://', ''),
    uriFromPath: (p: string) => `file://${p}`,
    mergeRoots: () => ({ here: '/workspace', repo: '/workspace' }),
    defaultRoots: () => ({ here: '/workspace', repo: '/workspace' }),
    getDocumentText: async () => text,
    getWorkspaceSpwFiles: async () => [],
    resolveReferencePath: async () => null,
    suggestNearbyReference: async () => null,
    mapWithConcurrency: async (items: any[], _c: number, fn: any) => Promise.all(items.map(fn)),
    sendNotification: (_method: string, params: any) => {
      if (params?.diagnostics) diagnostics.push(...params.diagnostics)
    },
    log: () => {},
    trialRunSpw: () => ({ success: true }),
    loadObservableState: async () => ({}),
    observableState: null,
    observableStateLoadedAt: 0,
    ...overrides,
  } as unknown as HandlerDeps & { diagnostics: LspDiagnostic[] }
}

// ── Lexer errors: the first tier ─────────────────────────────

describe('diagnostics — lexer errors reach the editor', () => {
  it('publishes a lexer error from a parse that still succeeds, in the lexer\'s words', async () => {
    const text = '^["x"]{\n  a: "unterminated\n}'
    const parseResult = parse(text, { eventPolicy: 'diagnostics' })
    expect(parseResult.success).toBe(true)
    const deps = makeDeps({ text })
    ;(deps.serverIndex as any).getDocument = () => ({ text, filePath: '/workspace/test.spw', selectorHits: [], parseResult })
    await publishDiagnostics('file:///test.spw', deps)
    const lexed = deps.diagnostics.filter(d => d.source === 'spw' && d.severity === 1)
    expect(lexed.map(d => d.message)).toContain('Unterminated string literal')
    expect(lexed.find(d => d.message === 'Unterminated string literal')!.range.start.line).toBe(1)
  })

  it('warns where a surface the parser accepts degraded to prose', async () => {
    const text = 'x }} ~"b.spw" {'
    const parseResult = parse(text, { eventPolicy: 'diagnostics' })
    expect(parseResult.completeness?.proseFallback).toBe(true)
    const deps = makeDeps({ text })
    ;(deps.serverIndex as any).getDocument = () => ({ text, filePath: '/workspace/test.spw', selectorHits: [], parseResult })
    await publishDiagnostics('file:///test.spw', deps)
    const degraded = deps.diagnostics.filter(d => d.source === 'spw' && d.message.startsWith('surface degraded to prose'))
    expect(degraded).toHaveLength(1)
    expect(degraded[0]!.severity).toBe(2)
  })

  it('warns at an open bracket the parser read as a hole, not as prose', async () => {
    const text = 'note {\n  spwashi[29'
    const parseResult = parse(text, { eventPolicy: 'diagnostics' })
    expect(parseResult.completeness?.holes).toHaveLength(2)
    const deps = makeDeps({ text })
    ;(deps.serverIndex as any).getDocument = () => ({ text, filePath: '/workspace/test.spw', selectorHits: [], parseResult })
    await publishDiagnostics('file:///test.spw', deps)
    const spw = deps.diagnostics.filter(d => d.source === 'spw')
    expect(spw.some(d => d.message.startsWith('surface degraded to prose'))).toBe(false)
    const hole = spw.find(d => d.message.includes('read as a hole'))!
    expect(hole).toMatchObject({ severity: 2, range: { start: { line: 1, character: 9 }, end: { line: 1, character: 10 } } })
    expect(hole.message).toBe('spwashi[ is still open at the end of the surface; read as a hole owed ]}')
  })

  it('warns at each bracket left open inside another, once each', async () => {
    const text = '^["one"]{ x(1 }\n^["two"]{ y{2\n  z( }'
    const parseResult = parse(text, { eventPolicy: 'diagnostics' })
    const deps = makeDeps({ text })
    ;(deps.serverIndex as any).getDocument = () => ({ text, filePath: '/workspace/test.spw', selectorHits: [], parseResult })
    await publishDiagnostics('file:///test.spw', deps)
    const said = deps.diagnostics.map(d => `${d.source} ${d.range.start.line}:${d.range.start.character} ${d.message}`)
    expect(said).toEqual([
      'spw 0:11 x( is still open at the } on line 1; read as a hole owed )',
      'spw 2:3 z( is still open at the } on line 3; read as a hole owed )',
      'spw 1:8 { is still open at the end of the surface; read as a hole owed }',
    ])
  })
})

// ── Brace physics: unmatched braces ──────────────────────────

describe('diagnostics — unmatched braces', () => {
  it('reports unclosed opening brace', async () => {
    const deps = makeDeps({ text: '^["test"] {' })
    await publishDiagnostics('file:///test.spw', deps)
    const braceErrors = deps.diagnostics.filter(d => d.source === 'spw-physics' && d.message.includes('Unclosed'))
    expect(braceErrors.length).toBe(1)
    expect(braceErrors[0].range.start.line).toBe(0)
  })

  it('reports extra closing brace', async () => {
    const deps = makeDeps({ text: '}' })
    await publishDiagnostics('file:///test.spw', deps)
    const braceErrors = deps.diagnostics.filter(d => d.source === 'spw-physics' && d.message.includes('Unmatched closing'))
    expect(braceErrors.length).toBe(1)
    expect(braceErrors[0].range.start.line).toBe(0)
  })

  it('ignores braces written inside prose', async () => {
    // Counted from the token stream, so a brace in a string is a character in
    // a string. Re-scanning the text made this document read as unbalanced.
    const deps = makeDeps({
      text: [
        '^["test"] {',
        '  shape: `ONF records operator {kind, form, surface`,',
        '  pair: `Frame [], Body {}, Scope ()`,',
        '}',
      ].join('\n'),
    })
    await publishDiagnostics('file:///test.spw', deps)
    const braceErrors = deps.diagnostics.filter(d =>
      d.source === 'spw-physics' && (d.message.includes('Unclosed') || d.message.includes('Unmatched'))
    )
    expect(braceErrors).toEqual([])
  })

  it('still reports a real imbalance in a file that also has prose braces', async () => {
    const deps = makeDeps({
      text: ['^["test"] {', '  note: `a { in prose`,', '  ^["inner"] {'].join('\n'),
    })
    await publishDiagnostics('file:///test.spw', deps)
    const unclosed = deps.diagnostics.filter(d =>
      d.source === 'spw-physics' && d.message.includes('Unclosed')
    )
    expect(unclosed.length).toBe(2)
  })

  it('passes for balanced braces', async () => {
    const deps = makeDeps({ text: '^["test"] {\n  ~#key: value\n}' })
    await publishDiagnostics('file:///test.spw', deps)
    const braceErrors = deps.diagnostics.filter(d =>
      d.source === 'spw-physics' && (d.message.includes('Unclosed') || d.message.includes('Unmatched'))
    )
    expect(braceErrors.length).toBe(0)
  })

  it('ignores braces inside strings', async () => {
    const deps = makeDeps({ text: '~#key: "{ not a brace }"' })
    await publishDiagnostics('file:///test.spw', deps)
    const braceErrors = deps.diagnostics.filter(d =>
      d.source === 'spw-physics' && (d.message.includes('Unclosed') || d.message.includes('Unmatched'))
    )
    expect(braceErrors.length).toBe(0)
  })

  it('ignores braces inside quoted text that contains apostrophes', async () => {
    const deps = makeDeps({ text: '~#quote: "don\'t {"' })
    await publishDiagnostics('file:///test.spw', deps)
    const braceErrors = deps.diagnostics.filter(d =>
      d.source === 'spw-physics' && (d.message.includes('Unclosed') || d.message.includes('Unmatched'))
    )
    expect(braceErrors.length).toBe(0)
  })

  it('ignores braces after line comments', async () => {
    const deps = makeDeps({ text: '// { comment brace' })
    await publishDiagnostics('file:///test.spw', deps)
    const braceErrors = deps.diagnostics.filter(d =>
      d.source === 'spw-physics' && (d.message.includes('Unclosed') || d.message.includes('Unmatched'))
    )
    expect(braceErrors.length).toBe(0)
  })

  it('reports multiple unclosed braces', async () => {
    const deps = makeDeps({ text: '{\n  {\n    content' })
    await publishDiagnostics('file:///test.spw', deps)
    const braceErrors = deps.diagnostics.filter(d => d.source === 'spw-physics' && d.message.includes('Unclosed'))
    expect(braceErrors.length).toBe(2)
  })
})

// ── Brace physics: depth budget ──────────────────────────────

describe('diagnostics — depth budget', () => {
  it('warns when nesting exceeds 4', async () => {
    const deps = makeDeps({ text: '{\n{\n{\n{\n{\ncontent\n}\n}\n}\n}\n}' })
    await publishDiagnostics('file:///test.spw', deps)
    const depthWarnings = deps.diagnostics.filter(d => d.message.includes('Nesting depth'))
    expect(depthWarnings.length).toBe(1)
    expect(depthWarnings[0].message).toContain('5')
  })

  it('no warning at depth 4', async () => {
    const deps = makeDeps({ text: '{\n{\n{\n{\ncontent\n}\n}\n}\n}' })
    await publishDiagnostics('file:///test.spw', deps)
    const depthWarnings = deps.diagnostics.filter(d => d.message.includes('Nesting depth'))
    expect(depthWarnings.length).toBe(0)
  })
})

// ── Folding ranges ───────────────────────────────────────────

describe('folding ranges', () => {
  it('creates ranges for brace blocks', () => {
    const deps = makeDeps({ text: '^["test"] {\n  content\n}' })
    const ranges = foldingRanges({ textDocument: { uri: 'file:///test.spw' } }, deps)
    expect(ranges.length).toBe(1)
    expect(ranges[0]).toEqual({ startLine: 0, endLine: 2 })
  })

  it('handles nested brace blocks', () => {
    const deps = makeDeps({ text: '^["outer"] {\n  ^["inner"] {\n    content\n  }\n}' })
    const ranges = foldingRanges({ textDocument: { uri: 'file:///test.spw' } }, deps)
    expect(ranges.length).toBe(2)
  })

  it('creates comment folding for block comments', () => {
    const deps = makeDeps({ text: '/* start\n  middle\n  end */' })
    const ranges = foldingRanges({ textDocument: { uri: 'file:///test.spw' } }, deps)
    const commentRanges = ranges.filter(r => r.kind === 'comment')
    expect(commentRanges.length).toBe(1)
  })

  it('folds consecutive hash comments', () => {
    const deps = makeDeps({ text: '# line 1\n# line 2\n# line 3\ncontent' })
    const ranges = foldingRanges({ textDocument: { uri: 'file:///test.spw' } }, deps)
    const commentRanges = ranges.filter(r => r.kind === 'comment')
    expect(commentRanges.length).toBe(1)
    expect(commentRanges[0]).toEqual({ startLine: 0, endLine: 2, kind: 'comment' })
  })

  it('ignores braces inside strings, backticks, comments, and URLs while folding multiline frames', () => {
    const text = [
      '^["scene"]{',                      // 0
      '  note: "don\'t { break"',        // 1
      '  code: `inline { brace`',        // 2
      '  # comment with { brace',        // 3
      '  items: #[',                     // 4
      '    `one`,',                      // 5
      '    `two`,',                      // 6
      '  ][reg=set]',                    // 7
      '}',                               // 8
    ].join('\n')
    const deps = makeDeps({ text })
    const ranges = foldingRanges({ textDocument: { uri: 'file:///test.spw' } }, deps)
    expect(ranges).toEqual([
      { startLine: 0, endLine: 8 },
      { startLine: 4, endLine: 7 },
    ])
  })
})
