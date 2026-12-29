/**
 * Lexer Unit Tests
 */

import { describe, it, expect } from 'vitest'
import { lex } from './index'

describe('Lexer', () => {
  describe('Operators', () => {
    it.each([
      ['!', 'OPERATOR'],
      ['^', 'OPERATOR'],
      ['~', 'OPERATOR'],
      ['?', 'OPERATOR'],
      ['*', 'OPERATOR'],
      ['@', 'OPERATOR'],
      ['#', 'OPERATOR'],
      ['&', 'OPERATOR'],
      ['$', 'OPERATOR'],
      ['%', 'OPERATOR'],
    ])('tokenizes %s as OPERATOR', (input) => {
      const { tokens } = lex(input)
      const nonWhitespace = tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
      expect(nonWhitespace.length).toBeGreaterThan(0)
      expect(nonWhitespace[0].type).toBe('OPERATOR')
      expect(nonWhitespace[0].value).toBe(input)
    })

    it('keeps ==, !=, <=, >= as separate Spw operators/delimiters by default and fuses COMPARISON only under opt-in profile', () => {
      const def = lex('== != <= >=')
      const sig = def.tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
      expect(sig.map(t => [t.type, t.value])).toEqual([
        ['OPERATOR', '='],
        ['OPERATOR', '='],
        ['OPERATOR', '!'],
        ['OPERATOR', '='],
        ['CAPSULE_OPEN', '<'],
        ['OPERATOR', '='],
        ['CAPSULE_CLOSE', '>'],
        ['OPERATOR', '='],
      ])

      const optIn = lex('== != <= >=', { profile: 'comparison' })
      const optSig = optIn.tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
      expect(optSig.map(t => [t.type, t.value])).toEqual([
        ['COMPARISON', '=='],
        ['COMPARISON', '!='],
        ['COMPARISON', '<='],
        ['COMPARISON', '>='],
      ])
    })
  })

  describe('Modifiers', () => {
    it.each([
      ['bone', 'MODIFIER'],
      ['boon', 'MODIFIER'],
      ['bane', 'MODIFIER'],
      ['bonk', 'MODIFIER'],
      ['honk', 'MODIFIER'],
    ])('tokenizes %s as %s', (input, expectedType) => {
      const { tokens } = lex(input)
      const nonWhitespace = tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
      expect(nonWhitespace[0].type).toBe(expectedType)
      expect(nonWhitespace[0].value).toBe(input)
    })
  })

  describe('Containers', () => {
    it('tokenizes parentheses', () => {
      const { tokens } = lex('()')
      const filtered = tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
      expect(filtered[0].type).toBe('CONTAINER_OPEN')
      expect(filtered[0].value).toBe('(')
      expect(filtered[1].type).toBe('CONTAINER_CLOSE')
      expect(filtered[1].value).toBe(')')
    })

    it('tokenizes brackets', () => {
      const { tokens } = lex('[]')
      const filtered = tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
      expect(filtered[0].type).toBe('CONTAINER_OPEN')
      expect(filtered[0].value).toBe('[')
      expect(filtered[1].type).toBe('CONTAINER_CLOSE')
      expect(filtered[1].value).toBe(']')
    })

    it('tokenizes braces', () => {
      const { tokens } = lex('{}')
      const filtered = tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
      expect(filtered[0].type).toBe('CONTAINER_OPEN')
      expect(filtered[0].value).toBe('{')
      expect(filtered[1].type).toBe('CONTAINER_CLOSE')
      expect(filtered[1].value).toBe('}')
    })
  })

  describe('Literals', () => {
    it('tokenizes double-quoted strings', () => {
      const { tokens } = lex('"hello"')
      const filtered = tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
      expect(filtered[0].type).toBe('STRING')
      expect(filtered[0].value).toBe('"hello"')
    })

    it('tokenizes single-quoted strings', () => {
      const { tokens } = lex("'world'")
      const filtered = tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
      expect(filtered[0].type).toBe('STRING')
      expect(filtered[0].value).toBe("'world'")
    })

    it('tokenizes integers', () => {
      const { tokens } = lex('42')
      const filtered = tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
      expect(filtered[0].type).toBe('NUMBER')
      expect(filtered[0].value).toBe('42')
    })

    it('tokenizes floats', () => {
      const { tokens } = lex('3.14')
      const filtered = tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
      expect(filtered[0].type).toBe('NUMBER')
      expect(filtered[0].value).toBe('3.14')
    })

    it('tokenizes signed, scientific, and unit-suffixed numbers directly as NUMBER', () => {
      const { tokens } = lex('%level[-30] %gain[+6] 280ms 1.5e-3 +30mV')
      const numbers = tokens.filter(t => t.type === 'NUMBER')
      expect(numbers.map(t => [t.value, t.unit])).toEqual([
        ['-30', undefined],
        ['+6', undefined],
        ['280ms', 'ms'],
        ['1.5e-3', undefined],
        ['+30mV', 'mV'],
      ])
    })

    it('tokenizes thousands-grouped and fractional-grouped numbers without touching underscore slugs', () => {
      const { tokens, events } = lex('cap: 1_090_000..1_900_000 eps: 0.000_001 slug: !0_0_24_24 ratio: 4_5_to_1')
      expect(events.filter(e => e.type === 'error')).toEqual([])
      const sig = tokens
        .filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
        .map(t => `${t.type}:${t.value}`)
      expect(sig).toEqual([
        'IDENTIFIER:cap',
        'COLON::',
        'NUMBER:1_090_000',
        'CONNECTOR:..',
        'NUMBER:1_900_000',
        'IDENTIFIER:eps',
        'COLON::',
        'NUMBER:0.000_001',
        'IDENTIFIER:slug',
        'COLON::',
        'OPERATOR:!',
        'NUMBER:0',
        'IDENTIFIER:_0_24_24',
        'IDENTIFIER:ratio',
        'COLON::',
        'NUMBER:4',
        'IDENTIFIER:_5_to_1',
      ])
    })

    it('closes nested capsules <a<b>> as two CAPSULE_CLOSE tokens when no stream is open', () => {
      const { tokens } = lex('<a<b>>')
      const sig = tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
      expect(sig.map(t => t.type)).toEqual([
        'CAPSULE_OPEN',
        'IDENTIFIER',
        'CAPSULE_OPEN',
        'IDENTIFIER',
        'CAPSULE_CLOSE',
        'CAPSULE_CLOSE',
      ])
    })

    it('stamps leftGap and rightGap edges on anchor tokens', () => {
      const { tokens } = lex('foo= bar\nbaz\n\nqux')
      const sig = tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
      expect(sig.map(t => [t.value, t.leftGap, t.rightGap])).toEqual([
        ['foo', 'start', 'tight'],
        ['=', 'tight', 'open'],
        ['bar', 'open', 'cadence'],
        ['baz', 'cadence', 'episode'],
        ['qux', 'episode', 'end'],
      ])
    })

    it('tokenizes booleans', () => {
      const { tokens: trueTokens } = lex('true')
      const { tokens: falseTokens } = lex('false')

      const trueFiltered = trueTokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
      const falseFiltered = falseTokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')

      expect(trueFiltered[0].type).toBe('BOOLEAN')
      expect(trueFiltered[0].value).toBe('true')
      expect(falseFiltered[0].type).toBe('BOOLEAN')
      expect(falseFiltered[0].value).toBe('false')
    })
  })

  describe('Identifiers', () => {
    it('tokenizes simple identifiers', () => {
      const { tokens } = lex('myVar')
      const filtered = tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
      expect(filtered[0].type).toBe('IDENTIFIER')
      expect(filtered[0].value).toBe('myVar')
    })

    it('tokenizes identifiers with numbers', () => {
      const { tokens } = lex('var123')
      const filtered = tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
      expect(filtered[0].type).toBe('IDENTIFIER')
      expect(filtered[0].value).toBe('var123')
    })

    it('tokenizes snake_case identifiers', () => {
      const { tokens } = lex('my_var')
      const filtered = tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
      expect(filtered[0].type).toBe('IDENTIFIER')
      expect(filtered[0].value).toBe('my_var')
    })
  })

  describe('Connectors', () => {
    it('tokenizes flow connector', () => {
      const { tokens } = lex('..')
      const filtered = tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
      expect(filtered[0].type).toBe('CONNECTOR')
      expect(filtered[0].value).toBe('..')
    })

    it('tokenizes mapping connector', () => {
      const { tokens } = lex('->')
      const filtered = tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
      expect(filtered[0].type).toBe('CONNECTOR')
      expect(filtered[0].value).toBe('->')
    })

    it('tokenizes project-join as one connector', () => {
      const { tokens } = lex('~>')
      const filtered = tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
      expect(filtered[0].type).toBe('CONNECTOR')
      expect(filtered[0].value).toBe('~>')
    })

    it('tokenizes <-> bidirectional bridge as one connector without opening a capsule', () => {
      const { tokens, events } = lex('a <-> b')
      expect(events.filter(e => e.type === 'error')).toEqual([])
      const sig = tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
      expect(sig.map(t => [t.type, t.value])).toEqual([
        ['IDENTIFIER', 'a'],
        ['CONNECTOR', '<->'],
        ['IDENTIFIER', 'b'],
      ])
    })

    it('disambiguates infix subtraction, signed numbers, vectors, hyphens, flags, and bullets', () => {
      const expr = lex('pulse[t] - draw[t] + -4 - +2 (a + b)-1 v[1 -4 +3] foo-bar')
      expect(expr.events.filter(e => e.type === 'error')).toEqual([])
      const sig = expr.tokens
        .filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
        .map(t => `${t.type}:${t.value}`)
      expect(sig).toEqual([
        'IDENTIFIER:pulse',
        'CONTAINER_OPEN:[',
        'IDENTIFIER:t',
        'CONTAINER_CLOSE:]',
        'CONNECTOR:-',
        'IDENTIFIER:draw',
        'CONTAINER_OPEN:[',
        'IDENTIFIER:t',
        'CONTAINER_CLOSE:]',
        'CONNECTOR:+',
        'NUMBER:-4',
        'CONNECTOR:-',
        'NUMBER:+2',
        'CONTAINER_OPEN:(',
        'IDENTIFIER:a',
        'CONNECTOR:+',
        'IDENTIFIER:b',
        'CONTAINER_CLOSE:)',
        'CONNECTOR:-',
        'NUMBER:1',
        'IDENTIFIER:v',
        'CONTAINER_OPEN:[',
        'NUMBER:1',
        'NUMBER:-4',
        'NUMBER:+3',
        'CONTAINER_CLOSE:]',
        'IDENTIFIER:foo-bar',
      ])

      // Line-leading bullet and CLI double-hyphen flag must not become binary connectors
      const bulletAndFlag = lex('- item\n--flag')
      expect(bulletAndFlag.tokens.some(t => t.type === 'CONNECTOR')).toBe(false)
    })

    it('tokenizes path connector', () => {
      const { tokens } = lex('/')
      const filtered = tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
      expect(filtered[0].type).toBe('CONNECTOR')
      expect(filtered[0].value).toBe('/')
    })
  })

  describe('Extended containers', () => {
    it('treats ((x)) as nested scope parens by default and n-range only with opt-in profile', () => {
      const def = lex('((x))').tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
      expect(def.map(t => t.type)).toEqual([
        'CONTAINER_OPEN',
        'CONTAINER_OPEN',
        'IDENTIFIER',
        'CONTAINER_CLOSE',
        'CONTAINER_CLOSE',
      ])
      const optIn = lex('((x))', { profile: 'nrange' }).tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
      expect(optIn[0].type).toBe('NRANGE_OPEN')
      expect(optIn[optIn.length - 1].type).toBe('NRANGE_CLOSE')
    })

    it('tokenizes streaming delimiters', () => {
      const { tokens } = lex('<< ![] >>')
      const filtered = tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
      expect(filtered[0].type).toBe('STREAM_OPEN')
      expect(filtered[filtered.length - 1].type).toBe('STREAM_CLOSE')
    })

    it('tokenizes capsule shell', () => {
      const { tokens } = lex('<c[]{ }>')
      const filtered = tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
      expect(filtered[0].type).toBe('CAPSULE_OPEN')
      expect(filtered[filtered.length - 1].type).toBe('CAPSULE_CLOSE')
    })
  })

  describe('Punctuation', () => {
    it('tokenizes colon', () => {
      const { tokens } = lex(':')
      const filtered = tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
      expect(filtered[0].type).toBe('COLON')
    })

    it('tokenizes comma', () => {
      const { tokens } = lex(',')
      const filtered = tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
      expect(filtered[0].type).toBe('COMMA')
    })
  })

  describe('Comments', () => {
    it('tokenizes single-line comments', () => {
      const { tokens } = lex('// this is a comment')
      const comments = tokens.filter(t => t.type === 'COMMENT')
      expect(comments.length).toBe(1)
    })
  })

  describe('Whitespace', () => {
    it('tokenizes spaces', () => {
      const { tokens } = lex('   ')
      const whitespace = tokens.filter(t => t.type === 'WHITESPACE')
      expect(whitespace.length).toBeGreaterThan(0)
    })

    it('tokenizes newlines', () => {
      const { tokens } = lex('\n\n')
      const whitespace = tokens.filter(t => t.type === 'WHITESPACE')
      expect(whitespace.length).toBeGreaterThan(0)
    })
  })

  describe('Position Tracking', () => {
    it('tracks line and column correctly', () => {
      const { tokens } = lex('first\nsecond')
      const identifiers = tokens.filter(t => t.type === 'IDENTIFIER')

      expect(identifiers[0].span.start.line).toBe(1)
      expect(identifiers[0].span.start.column).toBe(1)

      expect(identifiers[1].span.start.line).toBe(2)
      expect(identifiers[1].span.start.column).toBe(1)
    })

    it('tracks offset correctly', () => {
      const { tokens } = lex('ab cd')
      const identifiers = tokens.filter(t => t.type === 'IDENTIFIER')

      expect(identifiers[0].span.start.offset).toBe(0)
      expect(identifiers[0].span.end.offset).toBe(2)

      expect(identifiers[1].span.start.offset).toBe(3)
      expect(identifiers[1].span.end.offset).toBe(5)
    })
  })

  describe('Complex Inputs', () => {
    it('tokenizes operator with modifier', () => {
      const { tokens } = lex('boon!')
      const filtered = tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')

      expect(filtered[0].type).toBe('MODIFIER')
      expect(filtered[0].value).toBe('boon')
      expect(filtered[1].type).toBe('OPERATOR')
      expect(filtered[1].value).toBe('!')
    })

    it('tokenizes complete expression', () => {
      const { tokens } = lex('!boon["hello"]')
      const filtered = tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')

      expect(filtered.map(t => t.type)).toEqual([
        'OPERATOR',
        'MODIFIER',
        'CONTAINER_OPEN',
        'STRING',
        'CONTAINER_CLOSE',
      ])
    })

    it('tokenizes modifier chains with ground operator', () => {
      // Note: '.' is now the Ground operator (quantum nomenclature), not a DOT punctuation token
      const { tokens } = lex('bone.boon!')
      const filtered = tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')

      expect(filtered.map(t => t.type)).toEqual([
        'MODIFIER',
        'OPERATOR', // Ground operator (.)
        'MODIFIER',
        'OPERATOR', // Action operator (!)
      ])
      expect(filtered[1].value).toBe('.')
    })

    it('tokenizes flow chain', () => {
      const { tokens } = lex('a .. b .. c')
      const filtered = tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')

      expect(filtered.map(t => t.type)).toEqual([
        'IDENTIFIER',
        'CONNECTOR',
        'IDENTIFIER',
        'CONNECTOR',
        'IDENTIFIER',
      ])
    })
  })

  describe('Phrases', () => {
    it('tokenizes backtick phrase as PHRASE', () => {
      const { tokens } = lex('`hello world`')
      const filtered = tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
      expect(filtered[0].type).toBe('PHRASE')
      expect(filtered[0].value).toBe('`hello world`')
    })

    it('tokenizes empty backtick phrase', () => {
      const { tokens } = lex('``')
      const filtered = tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
      expect(filtered[0].type).toBe('PHRASE')
      expect(filtered[0].value).toBe('``')
    })

    it('tokenizes phrase adjacent to operator', () => {
      const { tokens } = lex('!`do this`')
      const filtered = tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
      expect(filtered[0].type).toBe('OPERATOR')
      expect(filtered[0].value).toBe('!')
      expect(filtered[1].type).toBe('PHRASE')
    })

    it('preserves multiline backtick phrases and reports an error when unterminated at EOF', () => {
      const multi = lex('`line one\nline two`')
      expect(multi.events.filter(e => e.type === 'error')).toEqual([])
      expect(multi.tokens.find(t => t.type === 'PHRASE')?.value).toBe('`line one\nline two`')

      const unclosed = lex('a: `unclosed\nb: 1')
      const errors = unclosed.events.filter(e => e.type === 'error')
      expect(errors).toHaveLength(1)
      expect((errors[0]!.data as { message?: string }).message).toBe('Unterminated backtick phrase')
    })
  })

  describe('Holes', () => {
    it('tokenizes standalone _ as HOLE', () => {
      const { tokens } = lex('_')
      const filtered = tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
      expect(filtered[0].type).toBe('HOLE')
      expect(filtered[0].value).toBe('_')
    })

    it('tokenizes _ in expression context', () => {
      const { tokens } = lex('f(_, x)')
      const filtered = tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
      const holes = filtered.filter(t => t.type === 'HOLE')
      expect(holes.length).toBe(1)
      expect(holes[0].value).toBe('_')
    })

    it('does not tokenize _foo as HOLE (identifier)', () => {
      const { tokens } = lex('_foo')
      const filtered = tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
      expect(filtered[0].type).toBe('IDENTIFIER')
      expect(filtered[0].value).toBe('_foo')
    })
  })

  describe('Dot-Facet', () => {
    it('tokenizes .{ as DOT operator (facet constructor)', () => {
      const { tokens } = lex('.{}')
      const filtered = tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
      expect(filtered[0].type).toBe('OPERATOR')
      expect(filtered[0].value).toBe('.')
      expect(filtered[1].type).toBe('CONTAINER_OPEN')
      expect(filtered[1].value).toBe('{')
    })

    it('does not treat .x as dot operator (dot inside identifier)', () => {
      const { tokens } = lex('foo.bar')
      const filtered = tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
      // foo.bar should be a single identifier (dot is part of identifier syntax)
      expect(filtered[0].type).toBe('IDENTIFIER')
      expect(filtered[0].value).toBe('foo.bar')
    })
  })

  describe('Refinements', () => {
    it('stops a particle name where a glued arrow starts (#>a->b)', () => {
      const { tokens } = lex('#>a->b')
      const sig = tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
      expect(sig.map(t => [t.type, t.value])).toEqual([
        ['PARTICLE', '#>a'],
        ['CONNECTOR', '->'],
        ['IDENTIFIER', 'b'],
      ])
    })

    it('keeps hyphenated boolean words as identifiers (true-story, false-positive)', () => {
      for (const word of ['true-story', 'false-positive']) {
        const { tokens, events } = lex(word)
        const sig = tokens.filter(t => t.type !== 'WHITESPACE' && t.type !== 'EOF')
        expect(sig.map(t => [t.type, t.value])).toEqual([['IDENTIFIER', word]])
        expect(events).toEqual([])
      }
    })

    it('reports unterminated string literals at EOF as well as newline', () => {
      const eof = lex('"unclosed')
      expect(eof.events.some(e => e.type === 'error' && (e.data as { message?: string }).message === 'Unterminated string literal')).toBe(true)
      const nl = lex('"unclosed\nnext')
      expect(nl.events.some(e => e.type === 'error' && (e.data as { message?: string }).message === 'Unterminated string literal')).toBe(true)
    })

    it('handles bare ~# at EOF without emitting an undefined-character error', () => {
      const res = lex('~#')
      const errors = res.events.filter(e => e.type === 'error')
      expect(errors).toHaveLength(1)
      expect((errors[0]!.data as { message?: string }).message).toBe('Expected identifier after ~#')
      expect(res.tokens.some(t => t.type === 'ANNOTATION' && t.value === '~#')).toBe(true)
    })

    it('skips per-token trace events across comments, connectors, modifiers, phrases, spreads, arrows and appositions when trace is off', () => {
      const sample = '// note\n# title\nboon a -> b => c ... `phrase` ~#(gloss)'
      const diag = lex(sample, { eventPolicy: 'diagnostics' })
      const traced = lex(sample, { eventPolicy: 'trace' })
      // Only tokenize enter + exit events generated when trace is off.
      expect(diag.eventCounts.generated).toBe(2)
      expect(diag.events).toEqual([])
      expect(traced.eventCounts.generated).toBeGreaterThan(10)
      expect(diag.tokens).toEqual(traced.tokens)
    })

    it('steps unknown non-BMP characters by full UTF-16 surrogate-pair width', () => {
      const src = '<({[🌾]})>,{[(<&>)]}'
      const res = lex(src)
      const errors = res.events.filter(e => e.type === 'error')
      expect(errors).toHaveLength(1)
      expect(errors[0]!.position.offset).toBe(4)
      expect((errors[0]!.data as { message?: string; found?: string }).found).toBe('🌾')
      expect((errors[0]!.data as { message?: string }).message).toBe('Unexpected character: 🌾')
      const comma = res.tokens.find(t => t.type === 'COMMA')!
      expect([comma.span.start.offset, comma.span.end.offset]).toEqual([10, 11])
      expect(src.slice(comma.span.start.offset, comma.span.end.offset)).toBe(',')

      const proseRes = lex('<🌾>', { profile: 'prose' })
      const textTok = proseRes.tokens.find(t => t.type === 'TEXT')!
      expect(textTok.value).toBe('🌾')
      expect([textTok.span.start.offset, textTok.span.end.offset]).toEqual([1, 3])
    })
  })
})
