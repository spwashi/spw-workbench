import { describe, it, expect } from 'vitest'
import { outlineFromSource } from '../handlers/outline'
import { withPlanFacts } from '../handlers/plan-outline'
import type { LspDocumentSymbol } from '../types'

/** Flatten to `name@startLine-endLine` for compact structural assertions. */
function flat(symbols: LspDocumentSymbol[], depth = 0): string[] {
  return symbols.flatMap((s) => [
    `${'  '.repeat(depth)}${s.name}@${s.range.start.line}-${s.range.end.line}`,
    ...flat(s.children ?? [], depth + 1),
  ])
}

function names(symbols: LspDocumentSymbol[]): string[] {
  return symbols.map((s) => s.name)
}

describe('outlineFromSource — every frame form is a landmark', () => {
  it('recognizes each way a frame can be written', () => {
    const source = [
      '~<rationale>{',
      '}',
      '^meta{',
      '}',
      '&"reading_compass"{',
      '}',
      '^["roots"]{',
      '}',
      '!boon["do"]{',
      '}',
      '?["ask"]{',
      '}',
    ].join('\n')

    expect(names(outlineFromSource(source))).toEqual([
      '~rationale',
      '^meta',
      '&reading_compass',
      '^roots',
      '!boon do',
      '?ask',
    ])
  })

  it('nests by brace depth and closes ranges at the matching brace', () => {
    const source = [
      '^["outer"]{', //   0
      '  ^["inner"]{', // 1
      '    @leaf: 1', //  2
      '  }', //           3
      '}', //             4
      '^["after"]{', //   5
      '}', //             6
    ].join('\n')

    expect(flat(outlineFromSource(source))).toEqual([
      '^outer@0-4',
      '  ^inner@1-3',
      '    @leaf@2-2',
      '^after@5-6',
    ])
  })
})

describe('outlineFromSource — marks are landmarks, never containers', () => {
  it('keeps an anchor to its own line so breadcrumbs stay honest', () => {
    // The regression this replaced: `#:surface` claimed every following line,
    // so the breadcrumb reported it while the cursor sat inside the frame.
    const source = [
      '#>anchor_name', //  0
      '#:surface', //      1
      '', //               2
      '^["body"]{', //     3
      '  x: 1', //         4
      '}', //              5
    ].join('\n')

    expect(flat(outlineFromSource(source))).toEqual([
      '#>anchor_name@0-0',
      '^body@3-5',
    ])
  })

  it('lists anchors only — a destination is a place you can go', () => {
    const symbols = outlineFromSource('#>anchor\n#:layer\n#!pragmatics\n')
    expect(names(symbols)).toEqual(['#>anchor'])
    expect(symbols[0]!.detail).toBe('anchor')
  })

  it('keeps a header stack of case and mood out of the outline entirely', () => {
    // The shape every canonical surface opens with: it classifies the file
    // rather than addressing it, so it is not a landmark.
    expect(outlineFromSource('#:layer #!pragmatics\n#:status #!draft\n')).toEqual([])
  })
})

describe('outlineFromSource — prose is not structure', () => {
  it('ignores `# comment` lines while keeping `#set` operators', () => {
    const source = ['# Lore.Land Plate Canon', '# a second comment line', '#[tagged]{', '}'].join('\n')
    expect(names(outlineFromSource(source))).toEqual(['#tagged'])
  })

  it('does not miscount braces that live inside strings', () => {
    const source = ['^["frame"]{', '  note: "a brace } in prose"', '}', '^["sibling"]{', '}'].join('\n')
    expect(flat(outlineFromSource(source))).toEqual(['^frame@0-2', '^sibling@3-4'])
  })

  it('truncates a prose-length label to one outline row', () => {
    const question = 'What invariant holds across every single frame in this surface?'
    const [symbol] = outlineFromSource(`?["${question}"]{\n}\n`)
    expect(symbol!.name.length).toBeLessThanOrEqual(48)
    expect(symbol!.name.endsWith('…')).toBe(true)
  })

  it('gives an unterminated frame the rest of the file', () => {
    const symbols = outlineFromSource('^["open"]{\n  x: 1\n  y: 2\n')
    expect(symbols[0]!.range.end.line).toBe(3)
  })
})

describe('withPlanFacts — a plan file lists the rows its fact frames hold', () => {
  const PLAN = [
    '@["card"]{',
    ' phase: #active',
    '}',
    '^["commits"]{',
    ' # Named, in order.',
    ' .[first_pass](1234abcd): "^seed[x] — the first pass"',
    ' ~[second_pass]: "&[lsp] — the second pass"',
    '}',
    '^["cache"]{',
    ' ~#status: "active"',
    ' ~#next_commit: "second_pass"',
    '}',
    '^["done"]{',
    ' ~#resolved(ordering): "Land this first? — yes"',
    '}',
    '^["stream"]{',
    ' >>[2026-11-28 10:00] note — words',
    '}',
  ].join('\n')
  const PLAN_PATH = '/repo/.agents/plans/demo/wip.spw'

  const rows = (symbols: LspDocumentSymbol[], frame: string) =>
    (symbols.find((s) => s.name === frame)?.children ?? []).map((c) => `${c.name} | ${c.detail}@${c.range.start.line}`)

  it('lists landed and planned commits in file order with a derived ordinal', () => {
    const symbols = withPlanFacts(outlineFromSource(PLAN), PLAN, PLAN_PATH)
    expect(rows(symbols, '^commits')).toEqual([
      '.[first_pass] | 1 · landed 1234abcd@5',
      '~[second_pass] | 2 · planned@6',
    ])
  })

  it('lists ^cache keys and ^done entries with their values', () => {
    const symbols = withPlanFacts(outlineFromSource(PLAN), PLAN, PLAN_PATH)
    expect(rows(symbols, '^cache')).toEqual(['~#status | active@9', '~#next_commit | second_pass@10'])
    expect(rows(symbols, '^done')).toEqual(['~#resolved(ordering) | Land this first? — yes@13'])
    expect(rows(symbols, '^stream')).toEqual([])
  })

  it('leaves the outline of a file that is not a plan as it was', () => {
    const before = flat(outlineFromSource(PLAN))
    expect(flat(withPlanFacts(outlineFromSource(PLAN), PLAN, '/repo/notes/wip.spw'))).toEqual(before)
    expect(flat(withPlanFacts(outlineFromSource(PLAN), PLAN, '/repo/.agents/plans/demo/notes.spw'))).toEqual(before)
  })
})
