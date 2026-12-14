import { describe, expect, it } from 'vitest'
import { lex } from './index'
import { parse, walkAST } from '../index'

describe('bare HTTP literals', () => {
  it.each(['https://spw.quest', 'HTTP://localhost:8080/a//b?q=one&v=2#part'])('keeps %s in the AST before a real comment', url => {
    const source = 'link = ' + url + ' // note'
    for (const eventPolicy of ['trace', 'none'] as const) {
      const result = parse(source, { eventPolicy })
      expect(result.completeness).toMatchObject({ complete: true, proseFallback: false })
      expect(result.tokens.filter(t => t.type === 'COMMENT').map(t => t.value)).toEqual(['// note'])
      const literals: string[] = []
      walkAST(result.ast!, node => {
        if (node.type === 'Literal') literals.push(source.slice(node.span.start.offset, node.span.end.offset).trim())
      })
      expect(literals).toEqual([url])
    }
  })

  it('leaves surrounding delimiters, following statements and line breaks intact', () => {
    const url = 'https://spw.quest/a'
    const source = 'links{' + url + ', next; last}\r\n// note'
    const tokens = lex(source).tokens
    expect(tokens.map(t => t.value)).toEqual(['links', '{', url, ',', ' ', 'next', ';', ' ', 'last', '}', '\r\n', '// note', ''])
    expect(parse(source).completeness.complete).toBe(true)
  })

  it('keeps quoted URLs, ordinary comments and non-scheme labels unchanged', () => {
    const tokens = lex('"https://example.org" // note\nlabel://text\nhttps:// note').tokens
    expect(tokens.filter(t => t.type === 'COMMENT').map(t => t.value)).toEqual(['// note', '//text', '// note'])
    expect(tokens.filter(t => t.type === 'STRING').map(t => t.value)).toEqual(['"https://example.org"'])
  })
})
