import { describe, expect, it } from 'vitest'
import { parseArgs, summarizeResults, validateSource } from './spw-syntax-validate'

describe('spw-syntax-validate', () => {
  it('surfaces recoverable lexer errors in FileResult and Summary even when parse.success is true', () => {
    const clean = validateSource('^["ok"]{ x: 1_000_000 , delta: pulse[t] - draw[t] }', 'sample.spw')
    expect(clean.success).toBe(true)
    expect(clean.errorCount).toBe(0)
    expect(clean.warningCount).toBe(0)

    const withLexErr = validateSource('^["bad"]{ note: a — b }', 'bad.spw')
    expect(withLexErr.success).toBe(true)
    expect(withLexErr.errorCount).toBe(1)
    expect(withLexErr.errors[0]?.message).toContain('Unexpected character: —')

    const summary = summarizeResults([clean, withLexErr])
    expect(summary.passed).toBe(2)
    expect(summary.failed).toBe(0)
    expect(summary.lexErrors).toBe(1)
  })

  it('passes path context to parse() so Spw.p plan commit refs validate cleanly', () => {
    const plan = validateSource(
      '^["commits"]{\n .[seed_slice](6aabb3c2): "^seed[lexer] — grouped numbers"\n}\n',
      '.agents/plans/example/wip.spw',
    )
    expect(plan.success).toBe(true)
    expect(plan.errorCount).toBe(0)
    expect(plan.warningCount).toBe(0)
  })

  it('fails closed on unknown CLI flags and missing option values', () => {
    expect(() => parseArgs(['node', 'spw-syntax-validate.ts', '--statz'])).toThrow(/Unknown option: --statz/)
    expect(() => parseArgs(['node', 'spw-syntax-validate.ts', '--match'])).toThrow(/Missing value for --match/)
    const valid = parseArgs(['node', 'spw-syntax-validate.ts', '--strict-lex', '--json', 'docs/theory'])
    expect(valid.strictLex).toBe(true)
    expect(valid.json).toBe(true)
    expect(valid.targets).toEqual(['docs/theory'])
  })
})
