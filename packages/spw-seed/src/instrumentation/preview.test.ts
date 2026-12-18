import { describe, it, expect } from 'vitest'
import { parse, previewAST } from '../index'

describe('previewAST', () => {
  it('returns a summary for a simple expression', () => {
    const result = parse('!["hi"] .. @out')
    const preview = previewAST(result.ast)
    expect(preview).toContain('!["hi"]')
    expect(preview).toContain('@')
  })

  it('handles missing AST gracefully', () => {
    expect(previewAST(null)).toBe('No AST')
  })

  it('keeps a slot written after a mark after it', () => {
    expect(previewAST(parse('x%[count]').ast)).toBe('x%[count]')
    expect(previewAST(parse('x[count]%').ast)).toBe('x[count]%')
    expect(previewAST(parse('spwashi[29].{role}').ast)).toBe('spwashi[29].{role}')
  })
})
