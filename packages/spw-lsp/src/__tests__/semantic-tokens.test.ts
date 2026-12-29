/**
 * Semantic Tokens Handler — Tests
 *
 * Verifies token classification, delta encoding, and edge cases
 * for the seed-backed semantic token scanner.
 */

import { describe, it, expect } from 'vitest'
import { parse } from '@spwashi/spw-seed'
import { roleTokens, semanticTokens, SEMANTIC_TOKENS_LEGEND } from '../handlers/semantic-tokens'
import type { HandlerDeps } from '../types'

// ── Token type / modifier indices (mirror handler constants) ──

const TT = {
  operator: 0, type: 1, variable: 2, property: 3,
  function: 4, string: 5, keyword: 6, comment: 7, number: 8,
} as const

const TM = {
  declaration:  1 << 0,
  definition:   1 << 1,
  readonly:     1 << 2,
  modification: 1 << 4,
  async:        1 << 5,
} as const

// ── Helpers ────────────────────────────────────────────────────

/** Build minimal HandlerDeps with a document returning `text`. */
function depsWithText(text: string): HandlerDeps {
  return {
    serverIndex: {
      getDocument: (uri: string) => ({ text }),
    },
  } as unknown as HandlerDeps
}

/** Parse the flat data array into readable token records. */
function decodeTokens(data: number[]) {
  const tokens: Array<{
    line: number; char: number; length: number;
    type: number; modifiers: number
  }> = []
  let line = 0, char = 0
  for (let i = 0; i < data.length; i += 5) {
    const deltaLine = data[i]
    const deltaChar = data[i + 1]
    line += deltaLine
    char = deltaLine === 0 ? char + deltaChar : deltaChar
    tokens.push({
      line, char, length: data[i + 2],
      type: data[i + 3], modifiers: data[i + 4],
    })
  }
  return tokens
}

function tokenize(text: string) {
  const result = semanticTokens(
    { textDocument: { uri: 'file:///test.spw' } },
    depsWithText(text),
  )
  return decodeTokens(result.data)
}

// ── Legend ──────────────────────────────────────────────────────

describe('SEMANTIC_TOKENS_LEGEND', () => {
  it('declares 11 token types (number for path-fit coloring, commitRef for landed hashes, hashlike for the rest)', () => {
    expect(SEMANTIC_TOKENS_LEGEND.tokenTypes).toHaveLength(11)
    expect(SEMANTIC_TOKENS_LEGEND.tokenTypes).toContain('number')
    expect(SEMANTIC_TOKENS_LEGEND.tokenTypes.slice(-2)).toEqual(['commitRef', 'hashlike'])
  })

  it('declares 6 token modifiers', () => {
    expect(SEMANTIC_TOKENS_LEGEND.tokenModifiers).toHaveLength(6)
  })
})

// ── Empty / missing input ──────────────────────────────────────

describe('empty and missing input', () => {
  it('returns empty data for missing uri', () => {
    const result = semanticTokens(
      { textDocument: { uri: '' } } as any,
      { serverIndex: { getDocument: () => null } } as unknown as HandlerDeps,
    )
    expect(result.data).toEqual([])
  })

  it('returns empty data for empty document', () => {
    const tokens = tokenize('')
    expect(tokens).toEqual([])
  })

  it('returns empty data for whitespace-only document', () => {
    const tokens = tokenize('   \n  \n')
    expect(tokens).toEqual([])
  })
})

// ── Comments ───────────────────────────────────────────────────

describe('comments', () => {
  it('classifies // as comment consuming rest of line', () => {
    const tokens = tokenize('// hello world')
    expect(tokens).toHaveLength(1)
    expect(tokens[0]).toMatchObject({
      line: 0, char: 0, length: 14,
      type: TT.comment, modifiers: 0,
    })
  })

  it('classifies inline comment after operator', () => {
    const tokens = tokenize('^// note')
    expect(tokens).toHaveLength(2)
    expect(tokens[0].type).toBe(TT.keyword) // ^
    expect(tokens[1].type).toBe(TT.comment)
  })

  it('does not treat // inside URLs as line comments and paints multiline strings and connectors cleanly', () => {
    const urlTokens = tokenize('link = https://spw.quest')
    expect(urlTokens.some(t => t.type === TT.comment)).toBe(false)

    const multi = tokenize('note: "first line\n  !not_an_op ?not_a_probe\n  done" !real')
    expect(multi.filter(t => t.line === 1)).toEqual([
      { line: 1, char: 0, length: 25, type: TT.string, modifiers: 0 },
    ])
    expect(multi.at(-1)).toMatchObject({ line: 2, type: TT.function, modifiers: TM.modification })

    const connectors = tokenize('a ~> b -> c <-> d => e')
    expect(connectors.map(t => [t.char, t.length, t.type, t.modifiers])).toEqual([
      [2, 2, TT.operator, TM.definition],
      [7, 2, TT.operator, TM.definition],
      [12, 3, TT.operator, TM.definition],
      [18, 2, TT.operator, TM.definition],
    ])

    const pct = tokenize('%errors[0.1%]')
    expect(pct.find(t => t.type === TT.number)).toMatchObject({ char: 8, length: 4, type: TT.number })

    const hyphenAlias = tokenize('@my-alias ##>my-root')
    expect(hyphenAlias).toEqual([
      { line: 0, char: 0, length: 9, type: TT.variable, modifiers: 0 },
      { line: 0, char: 10, length: 10, type: TT.keyword, modifiers: TM.declaration },
    ])
  })
})

// ── Operators ──────────────────────────────────────────────────

describe('single-character operators', () => {
  it('^ → keyword + declaration', () => {
    const tokens = tokenize('^')
    expect(tokens[0]).toMatchObject({ type: TT.keyword, modifiers: TM.declaration })
  })

  it('! → function + modification', () => {
    const tokens = tokenize('!')
    expect(tokens[0]).toMatchObject({ type: TT.function, modifiers: TM.modification })
  })

  it('? → function + async', () => {
    const tokens = tokenize('?')
    expect(tokens[0]).toMatchObject({ type: TT.function, modifiers: TM.async })
  })

  it('~ → variable', () => {
    const tokens = tokenize('~')
    expect(tokens[0]).toMatchObject({ type: TT.variable, modifiers: 0 })
  })

  it('= → property + readonly', () => {
    const tokens = tokenize('=')
    expect(tokens[0]).toMatchObject({ type: TT.property, modifiers: TM.readonly })
  })

  it('% → keyword', () => {
    const tokens = tokenize('%')
    expect(tokens[0]).toMatchObject({ type: TT.keyword, modifiers: 0 })
  })

  it('$ → variable (substrate)', () => {
    const tokens = tokenize('$')
    expect(tokens[0]).toMatchObject({ type: TT.variable, modifiers: 0 })
  })

  it('+ → operator', () => {
    const tokens = tokenize('+')
    expect(tokens[0]).toMatchObject({ type: TT.operator, modifiers: 0 })
  })
})

// ── Compound patterns ──────────────────────────────────────────

describe('compound patterns', () => {
  it('##>anchor → keyword + declaration (full match)', () => {
    const tokens = tokenize('##>my_anchor')
    expect(tokens).toHaveLength(1)
    expect(tokens[0]).toMatchObject({
      length: 12, type: TT.keyword, modifiers: TM.declaration,
    })
  })

  it('~#trait → property + declaration (full match)', () => {
    const tokens = tokenize('~#my_trait')
    expect(tokens).toHaveLength(1)
    expect(tokens[0]).toMatchObject({
      length: 10, type: TT.property, modifiers: TM.declaration,
    })
  })

  it('~#name(reading) → property head, paren operators, one string body', () => {
    const tokens = tokenize('~#lens(living system)')
    expect(tokens).toEqual([
      { line: 0, char: 0, length: 6, type: TT.property, modifiers: TM.declaration },  // ~#lens
      { line: 0, char: 6, length: 1, type: TT.operator, modifiers: TM.declaration },  // (
      { line: 0, char: 7, length: 13, type: TT.string, modifiers: 0 },                // living system
      { line: 0, char: 20, length: 1, type: TT.operator, modifiers: 0 },              // )
    ])
  })

  it('apposition body is prose: no number, keyword or string spill inside it', () => {
    const line = "#:depth #!computational ~#lens(it's the root map, 50% (half) done) $%[x]"
    const tokens = tokenize(line)
    const bodyStart = line.indexOf('(') + 1
    const bodyEnd = line.indexOf(') $%')
    const inside = tokens.filter((t) => t.char >= bodyStart && t.char < bodyEnd)
    expect(inside).toEqual([
      { line: 0, char: bodyStart, length: bodyEnd - bodyStart, type: TT.string, modifiers: 0 },
    ])
    // Painting resumes after the closing paren.
    expect(tokens.find((t) => t.char === bodyEnd + 2)).toMatchObject({ type: TT.keyword, length: 3 })
  })

  it('apposition parens paint as the same bracket material as bare parens', () => {
    const bare = tokenize('(x)')
    const apposition = tokenize('~#lens(x)')
    const parens = (tokens: typeof bare, open: number, close: number) =>
      [tokens.find((t) => t.char === open), tokens.find((t) => t.char === close)]
        .map((t) => ({ type: t?.type, modifiers: t?.modifiers }))
    expect(parens(apposition, 6, 8)).toEqual(parens(bare, 0, 2))
  })

  it('anonymous ~#(reading) paints its ~# head too', () => {
    const tokens = tokenize('~#(nearest neighbor)')
    expect(tokens[0]).toMatchObject({ char: 0, length: 2, type: TT.property, modifiers: TM.declaration })
    expect(tokens[2]).toMatchObject({ char: 3, length: 16, type: TT.string })
  })

  it('unterminated ~#name( falls back to the trait painter', () => {
    const tokens = tokenize('~#lens(open')
    expect(tokens[0]).toMatchObject({ char: 0, length: 6, type: TT.property, modifiers: TM.declaration })
    expect(tokens.some((t) => t.type === TT.string)).toBe(false)
  })

  it('#annotation → type', () => {
    const tokens = tokenize('#layer')
    expect(tokens).toHaveLength(1)
    expect(tokens[0]).toMatchObject({ type: TT.type, modifiers: 0 })
  })

  it('#!intent → function + modification (action orientation)', () => {
    const tokens = tokenize('#!pragmatics')
    expect(tokens).toHaveLength(1)
    expect(tokens[0]).toMatchObject({ type: TT.function, modifiers: TM.modification })
  })

  it('#:lens → type + definition (conceptual axis)', () => {
    const tokens = tokenize('#:depth')
    expect(tokens).toHaveLength(1)
    expect(tokens[0]).toMatchObject({ type: TT.type, modifiers: TM.definition })
  })

  it('#>anchor → keyword + declaration (navigation landmark)', () => {
    const tokens = tokenize('#>section')
    expect(tokens).toHaveLength(1)
    expect(tokens[0]).toMatchObject({ type: TT.keyword, modifiers: TM.declaration })
  })

  it('@root_name → variable (full name)', () => {
    const tokens = tokenize('@workspace')
    expect(tokens).toHaveLength(1)
    expect(tokens[0]).toMatchObject({
      length: 10, type: TT.variable, modifiers: 0,
    })
  })

  it('&[ → operator (2-char match)', () => {
    const tokens = tokenize('&[scope]')
    expect(tokens).toHaveLength(2) // &[ pair + ] bracket; "scope" is plain text (falls through)
    expect(tokens[0]).toMatchObject({ length: 2, type: TT.operator, modifiers: TM.definition })
    expect(tokens[1]).toMatchObject({ type: TT.operator, modifiers: 0 }) // ] close
  })

  it('[*] → keyword + definition', () => {
    const tokens = tokenize('[*]')
    expect(tokens).toHaveLength(1)
    expect(tokens[0]).toMatchObject({
      length: 3, type: TT.keyword, modifiers: TM.definition,
    })
  })

  it('*variant (sigil before identifier) → keyword', () => {
    const tokens = tokenize('*foo')
    expect(tokens).toHaveLength(1) // * is keyword, foo is plain
    expect(tokens[0]).toMatchObject({ type: TT.keyword, modifiers: 0 })
  })

  it('* alone (no following ident) → keyword + readonly (crystallize)', () => {
    const tokens = tokenize('* ')
    expect(tokens).toHaveLength(1)
    expect(tokens[0]).toMatchObject({ type: TT.keyword, modifiers: TM.readonly })
  })

  it('@dialect:Spw.f → keyword + definition', () => {
    const tokens = tokenize('@dialect:Spw.f')
    expect(tokens[0]).toMatchObject({ type: TT.keyword, modifiers: TM.definition })
  })

  it('=exp[ → property + declaration', () => {
    const tokens = tokenize('=exp[ id: flow.phi ]')
    expect(tokens[0]).toMatchObject({ type: TT.property, modifiers: TM.declaration })
  })

  it('!boon → function + modification (charged action)', () => {
    const tokens = tokenize('!boon')
    expect(tokens).toHaveLength(1)
    expect(tokens[0]).toMatchObject({ type: TT.function, modifiers: TM.modification, length: 5 })
  })

  it('<< stream digraph → operator + async', () => {
    const tokens = tokenize('<<')
    expect(tokens).toHaveLength(1)
    expect(tokens[0]).toMatchObject({ type: TT.operator, modifiers: TM.async, length: 2 })
  })
})

// ── Containers ─────────────────────────────────────────────────

describe('containers', () => {
  it('classifies braces as operator; open=declaration, <> digraph=definition', () => {
    const tokens = tokenize('[]{}()<>')
    // 6 singles + one <> digraph = 7 tokens
    expect(tokens).toHaveLength(7)
    for (const t of tokens.slice(0, 6)) {
      expect(t.type).toBe(TT.operator)
    }
    // opens: declaration; closes: 0
    expect(tokens[0].modifiers).toBe(TM.declaration) // [
    expect(tokens[1].modifiers).toBe(0) // ]
    expect(tokens[6]).toMatchObject({ type: TT.operator, modifiers: TM.definition, length: 2 }) // <>
  })
})

// ── Strings ────────────────────────────────────────────────────

describe('strings', () => {
  it('double-quoted string → string', () => {
    const tokens = tokenize('"hello world"')
    expect(tokens).toHaveLength(1)
    expect(tokens[0]).toMatchObject({
      length: 13, type: TT.string, modifiers: 0,
    })
  })

  it('single-quoted string → string', () => {
    const tokens = tokenize("'hello'")
    expect(tokens).toHaveLength(1)
    expect(tokens[0]).toMatchObject({ type: TT.string })
  })

  it('backtick string → string', () => {
    const tokens = tokenize('`code`')
    expect(tokens).toHaveLength(1)
    expect(tokens[0]).toMatchObject({ type: TT.string })
  })

  it('escaped quotes inside string', () => {
    const tokens = tokenize('"say \\"hi\\""')
    expect(tokens).toHaveLength(1)
    expect(tokens[0]).toMatchObject({ type: TT.string, length: 12 })
  })

  it('numbers → number', () => {
    const tokens = tokenize('42')
    expect(tokens).toHaveLength(1)
    expect(tokens[0]).toMatchObject({ type: TT.number })
  })

  it('time literal (3:30) → number', () => {
    const tokens = tokenize('3:30')
    expect(tokens).toHaveLength(1)
    expect(tokens[0]).toMatchObject({ type: TT.number, length: 4 })
  })

  it('fraction (1/2) → number', () => {
    const tokens = tokenize('1/2')
    expect(tokens).toHaveLength(1)
    expect(tokens[0]).toMatchObject({ type: TT.number, length: 3 })
  })
})

// ── Path navigation ergonomics ────────────────────────────────

describe('navigable path units', () => {
  it('~"path" is one variable+definition span', () => {
    const tokens = tokenize('~"plans/index.spw"')
    expect(tokens).toHaveLength(1)
    expect(tokens[0]).toMatchObject({
      length: '~"plans/index.spw"'.length,
      type: TT.variable,
      modifiers: TM.definition,
    })
  })

  it('~<label>"path" is one navigable span', () => {
    const raw = '~<core>"../core/index.spw"'
    const tokens = tokenize(raw)
    expect(tokens).toHaveLength(1)
    expect(tokens[0]).toMatchObject({
      length: raw.length,
      type: TT.variable,
      modifiers: TM.definition,
    })
  })

  it('~<.spw/foo.spw> angle path is one navigable span', () => {
    const raw = '~<.spw/agents.spw>'
    const tokens = tokenize(raw)
    expect(tokens).toHaveLength(1)
    expect(tokens[0]).toMatchObject({
      length: raw.length,
      type: TT.variable,
      modifiers: TM.definition,
    })
  })

  it('non-path ~<label> is not collapsed into a path unit', () => {
    // ~ then < then label then > — bare ~ should win, not full path unit
    const tokens = tokenize('~<core>')
    expect(tokens[0].type).toBe(TT.variable)
    expect(tokens[0].length).toBe(1) // just ~
  })

  it('@root/path is one navigable span', () => {
    const raw = '@spw/harness/memory-surface.spw'
    const tokens = tokenize(raw)
    expect(tokens).toHaveLength(1)
    expect(tokens[0]).toMatchObject({
      length: raw.length,
      type: TT.variable,
      modifiers: TM.definition,
    })
  })

  it('root binding keeps @name and ~"path" as separate navigable pieces', () => {
    const tokens = tokenize('@cluster: ~"path/to/file.spw"')
    expect(tokens[0]).toMatchObject({ type: TT.variable, length: 8 }) // @cluster
    const pathTok = tokens.find((t) => t.modifiers === TM.definition)
    expect(pathTok).toMatchObject({ type: TT.variable, modifiers: TM.definition })
  })
})

// ── Delta encoding ─────────────────────────────────────────────

describe('delta encoding', () => {
  it('tokens on the same line use delta char', () => {
    const tokens = tokenize('^ !')
    expect(tokens).toHaveLength(2)
    // First token at (0, 0), second at (0, 2)
    expect(tokens[0]).toMatchObject({ line: 0, char: 0 })
    expect(tokens[1]).toMatchObject({ line: 0, char: 2 })
  })

  it('tokens on different lines reset char offset', () => {
    const tokens = tokenize('^\n  !')
    expect(tokens).toHaveLength(2)
    expect(tokens[0]).toMatchObject({ line: 0, char: 0 })
    expect(tokens[1]).toMatchObject({ line: 1, char: 2 })
  })

  it('raw data matches LSP delta encoding spec', () => {
    // Two tokens: ^ at (0,0) and ! at (1,4)
    const result = semanticTokens(
      { textDocument: { uri: 'file:///test.spw' } },
      depsWithText('^\n    !'),
    )
    const d = result.data
    // Token 1: deltaLine=0, deltaChar=0, len=1, type=keyword, mod=declaration
    expect(d.slice(0, 5)).toEqual([0, 0, 1, TT.keyword, TM.declaration])
    // Token 2: deltaLine=1, deltaChar=4, len=1, type=function, mod=modification
    expect(d.slice(5, 10)).toEqual([1, 4, 1, TT.function, TM.modification])
  })
})

// ── Realistic .spw fragments ───────────────────────────────────

describe('realistic spw fragments', () => {
  it('frame declaration: ^["name"]{}', () => {
    const tokens = tokenize('^["roots"]{}')
    const types = tokens.map(t => t.type)
    // ^  [  "roots"  ]  {  }
    expect(types).toEqual([
      TT.keyword,   // ^
      TT.operator,  // [
      TT.string,    // "roots"
      TT.operator,  // ]
      TT.operator,  // {
      TT.operator,  // }
    ])
  })

  it('root binding: @name: ~"path"', () => {
    const tokens = tokenize('@cluster: ~"path/to/file.spw"')
    // @cluster  :  ~"path/to/file.spw" (path is one unit)
    expect(tokens[0]).toMatchObject({ type: TT.variable, length: 8 })
    const pathTok = tokens.find((t) => t.length === '~"path/to/file.spw"'.length)
    expect(pathTok).toMatchObject({ type: TT.variable, modifiers: TM.definition })
  })

  it('trait line: ~#goal: "description"', () => {
    const tokens = tokenize('~#goal: "Integrate the LSP"')
    expect(tokens[0]).toMatchObject({ type: TT.property, modifiers: TM.declaration })  // ~#goal
    expect(tokens[1]).toMatchObject({ type: TT.string })  // "Integrate the LSP"
  })

  it('stream entry: >>[date] type — content', () => {
    const tokens = tokenize('>>[2026-03-27 00:45] observe')
    // > > [ 2026 - 03 - 27 00 : 45 ] ...
    expect(tokens.length).toBeGreaterThan(0)
  })

  it('probe block: ?["question"]{}', () => {
    const tokens = tokenize('?["What?"]{}')
    expect(tokens[0]).toMatchObject({ type: TT.function, modifiers: TM.async }) // ?
    expect(tokens[1]).toMatchObject({ type: TT.operator, modifiers: TM.declaration }) // [ open
    expect(tokens[2]).toMatchObject({ type: TT.string }) // "What?"
  })

  it('multiline document preserves correct line offsets', () => {
    const doc = [
      '#:layer #!pragmatics',
      '',
      '^["roots"]{',
      ' @cluster: ~"path.spw"',
      '}',
    ].join('\n')
    const tokens = tokenize(doc)
    const lastToken = tokens[tokens.length - 1]
    expect(lastToken.line).toBe(4) // } on line 4
  })
})

describe('words are one unit', () => {
  const at = (text: string, word: string) => {
    const start = text.indexOf(word)
    return tokenize(text).filter((token) => token.char < start + word.length && start < token.char + token.length)
  }

  it('paints no number inside a name', () => {
    for (const name of ['q_2026_09_30', 'p10', 'v1', 'x2']) {
      expect(at(`key: ${name}\n`, name)).toEqual([])
    }
  })

  it('reads a digit-led run with letters as one number token', () => {
    for (const run of ['16px', '20s', '2026q4', '3rd', '1e9', '0xff', '03b1fe']) {
      const text = `key: ${run}\n`
      expect(at(text, run)).toEqual([{ line: 0, char: text.indexOf(run), length: run.length, type: TT.number, modifiers: 0 }])
    }
  })

  it('reads a digit-led run with an underscore as a name, unpainted', () => {
    expect(at('key: 3d_claymorphism_vibrant\n', '3d_claymorphism_vibrant')).toEqual([])
  })

  it('reads #8800ff as one label, as it reads #ff8800, and leaves #42 alone', () => {
    expect(at('a #8800ff b\n', '#8800ff')).toEqual([{ line: 0, char: 2, length: 7, type: TT.type, modifiers: 0 }])
    expect(at('a #ff8800 b\n', '#ff8800')).toEqual([{ line: 0, char: 2, length: 7, type: TT.type, modifiers: 0 }])
    expect(at('a #42 b\n', '#42').some((token) => token.type === TT.type)).toBe(false)
  })
})

describe('seed boundaries in editor roles', () => {
  const runs = (text: string) => tokenize(text).map(t => text.split('\n')[t.line].slice(t.char, t.char + t.length))

  it('agrees with the standalone reader when the index supplies plan tokens', () => {
    const path = '.agents/plans/example/wip.spw'
    const text = '.[numbers](1c82f96a): "quantities"\n>>[2026-12-28] verify — 42? ![go]\n+30mV'
    const parsed = parse(text, { path, eventPolicy: 'none' })
    expect(roleTokens(text, path, undefined, parsed)).toEqual(roleTokens(text, path))
  })

  it('uses original comment and quantity positions after dialect preprocessing', () => {
    const text = '#:dialect Spw.l\r\n# heading\r\n  +30mV'
    const parsed = parse(text, { eventPolicy: 'diagnostics' })
    expect(parsed.dialectPreprocessed).toBe(true)
    const roles = roleTokens(text, undefined, undefined, parsed)
    expect(roles).toEqual(roleTokens(text))
    expect(roles).toContainEqual(expect.objectContaining({ line: 1, char: 0, type: TT.comment }))
    expect(roles).toContainEqual(expect.objectContaining({ line: 2, char: 2, length: 5, type: TT.number }))
  })

  it('keeps units, signs, groups and percent endpoints whole', () => {
    const text = '1_090_000..1_900_000 0.000_001 +30mV 55%..86% -4 +3'
    expect(runs(text)).toEqual(['1_090_000', '..', '1_900_000', '0.000_001', '+30mV', '55%', '..', '86%', '-4', '+3'])
    expect(tokenize(text).filter(t => t.type === TT.number)).toHaveLength(8)
    expect(runs('0_0_24_24 4_5_to_1')).toEqual([])
  })

  it('separates subtraction and valences from hyphens in names and bullets', () => {
    expect(runs('pulse[t] - draw[t] (a+b)-1 <-> x || boon !bonk')).toEqual([
      '[', ']', '-', '[', ']', '(', '+', ')', '-', '1', '<->', '||', 'boon', '!bonk',
    ])
    expect(runs('- item\nfoo-bar --flag bane-frame')).toEqual([])
  })

  it('keeps figures bounded by stream prose even around quotes and sentence punctuation', () => {
    expect(runs('>>[2026-12-28] observe — 42? @root/path. ![ok] "unfinished\r\n!live')).toEqual([
      '>>', '@root/path', '!', '[', ']', '!',
    ])
    expect(runs('>> note — 42?\n<<\n>> 42')).toEqual(['>>', '<<', '>>', '42'])
  })

  it('resumes after a wildcard and takes inline hash comments through the line end', () => {
    expect(runs('/*\n!live;# !quiet\r\n#>anchor')).toEqual(['*', '!', '# !quiet', '#>anchor'])
    expect(tokenize('"unfinished\n# still a comment')[1].type).toBe(TT.comment)
  })
})
