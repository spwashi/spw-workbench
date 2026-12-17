import { describe, expect, it } from 'vitest'
import { compareSourceProjections } from './spw-refactor-check'

describe('Spw structural-projection verifier', () => {
  it('accepts spacing changes when the complete AST projection is unchanged', () => {
    const result = compareSourceProjections('{x}', '{ x }')
    expect(result.equivalent).toBe(true)
    expect(result.projection).toBe('ast-without-source-spans@1')
  })

  it('detects a boundary-kind change', () => {
    const result = compareSourceProjections('{x}', '[x]')
    expect(result.equivalent).toBe(false)
    expect(result.diffs[0]).toContain('mismatch')
  })

  it('refuses to certify two equally recovered inputs', () => {
    // An open brace reads as structure with a hole, which is recovered, not complete.
    const result = compareSourceProjections('{', '{')
    expect(result.equivalent).toBe(false)
    expect(result.diffs).toContain(
      'source A is not a complete structured parse (health=recovered; reasons=open_hole)',
    )
    expect(result.diffs).toContain(
      'source B is not a complete structured parse (health=recovered; reasons=open_hole)',
    )
  })
})
