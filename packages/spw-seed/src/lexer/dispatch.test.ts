import { describe, expect, it } from 'vitest'
import { buildLexerDispatch, describeLexerDispatch } from './dispatch'
import { lex } from './lex'
import { DEFAULT_LEX_PROFILE } from './profiles'

describe('first-character lexer dispatch', () => {
  it('exposes exact multi-matcher overlaps and O(1) unambiguous characters', () => {
    const entries = describeLexerDispatch()
    const byChar = new Map(entries.map(e => [e.char, e]))

    expect(byChar.get('#')).toEqual({
      char: '#',
      rules: ['hashLineProse', 'particle', 'operator'],
      ambiguous: true,
    })
    expect(byChar.get('~')).toEqual({
      char: '~',
      rules: ['connector', 'operator', 'apposition', 'annotation'],
      ambiguous: true,
    })
    expect(byChar.get('.')).toEqual({
      char: '.',
      rules: ['spread', 'connector', 'operator'],
      ambiguous: true,
    })
    expect(byChar.get('<')).toEqual({
      char: '<',
      rules: ['connector', 'operator', 'container'],
      ambiguous: true,
    })
    expect(byChar.get('+')).toEqual({
      char: '+',
      rules: ['connector', 'number'],
      ambiguous: true,
    })
    expect(byChar.get('-')).toEqual({
      char: '-',
      rules: ['connector', 'number'],
      ambiguous: true,
    })
    expect(byChar.get('!')).toEqual({ char: '!', rules: ['operator'], ambiguous: false })
    expect(byChar.get('>')).toEqual({ char: '>', rules: ['container'], ambiguous: false })
    expect(byChar.get('=')).toEqual({ char: '=', rules: ['arrow', 'operator'], ambiguous: true })
    expect(byChar.get(',')).toEqual({ char: ',', rules: ['comma'], ambiguous: false })
    expect(byChar.get(':')).toEqual({ char: ':', rules: ['colon'], ambiguous: false })
    expect(byChar.get('{')).toEqual({ char: '{', rules: ['container'], ambiguous: false })
    expect(byChar.get('a')).toEqual({ char: 'a', rules: ['identifier'], ambiguous: false })
    expect(byChar.get('0')).toEqual({ char: '0', rules: ['number'], ambiguous: false })

    const cmpByChar = new Map(describeLexerDispatch('comparison').map(e => [e.char, e]))
    expect(cmpByChar.get('<')).toEqual({
      char: '<',
      rules: ['connector', 'comparison', 'operator', 'container'],
      ambiguous: true,
    })
    expect(cmpByChar.get('!')).toEqual({
      char: '!',
      rules: ['comparison', 'operator'],
      ambiguous: true,
    })
  })

  it('caches built dispatch tables per profile reference and honors custom profile extensions', () => {
    expect(buildLexerDispatch()).toBe(buildLexerDispatch(DEFAULT_LEX_PROFILE))
    const custom = {
      ...DEFAULT_LEX_PROFILE,
      id: 'custom-test',
      extraOperators: ['§'],
      extraConnectors: ['::'],
    }
    const entries = new Map(describeLexerDispatch(custom).map(e => [e.char, e]))
    expect(entries.get('§')).toEqual({ char: '§', rules: ['operator'], ambiguous: false })
    expect(entries.get(':')).toEqual({ char: ':', rules: ['connector', 'colon'], ambiguous: true })

    const sig = lex('a :: § b', { profile: custom, eventPolicy: 'none' }).tokens.filter(
      t => t.type !== 'WHITESPACE' && t.type !== 'EOF',
    )
    expect(sig.map(t => [t.type, t.value])).toEqual([
      ['IDENTIFIER', 'a'],
      ['CONNECTOR', '::'],
      ['OPERATOR', '§'],
      ['IDENTIFIER', 'b'],
    ])
  })

  it('preserves hash-stage guard, appositions, URLs, and non-ASCII whitespace', () => {
    const stage = lex('a -> # -> b', { eventPolicy: 'none' }).tokens.filter(
      t => t.type !== 'WHITESPACE' && t.type !== 'EOF',
    )
    expect(stage.map(t => [t.type, t.value])).toEqual([
      ['IDENTIFIER', 'a'],
      ['CONNECTOR', '->'],
      ['OPERATOR', '#'],
      ['CONNECTOR', '->'],
      ['IDENTIFIER', 'b'],
    ])

    const nbsp = lex('a\u00A0b', { eventPolicy: 'none' }).tokens
    expect(nbsp.map(t => [t.type, t.value])).toEqual([
      ['IDENTIFIER', 'a'],
      ['WHITESPACE', '\u00A0'],
      ['IDENTIFIER', 'b'],
      ['EOF', ''],
    ])

    const appos = lex('~#lens(living system) https://spw.quest', { eventPolicy: 'none' }).tokens.filter(
      t => t.type !== 'WHITESPACE' && t.type !== 'EOF',
    )
    expect(appos.map(t => [t.type, t.value])).toEqual([
      ['APPOSITION', '~#lens(living system)'],
      ['STRING', 'https://spw.quest'],
    ])
  })
})
