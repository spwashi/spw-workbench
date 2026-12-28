import { describe, expect, it } from 'vitest'
import { parse } from '../parser'
import type { BulletNode, OperationNode, SequenceNode } from '../types'
import { lex } from './index'

/** The figures in an entry body: each run of tokens between its TEXT segments. */
function figuresOf(body: string): string[] {
  const tokens = lex(`>>[2026-10-12 22:30] note — ${body}`).tokens.filter(t => t.type !== 'EOF')
  const figures: string[] = []
  let run = ''
  for (const token of tokens.slice(1)) {
    if (token.type === 'TEXT') {
      if (run) figures.push(run)
      run = ''
    } else {
      run += token.value
    }
  }
  if (run) figures.push(run)
  return figures
}

describe('stream entry bodies are prose-first', () => {
  it.each([
    ['see ~"./a.spw" now', ['~"./a.spw"']],
    ['landed .[release_names](749899ee) today', ['.[release_names](749899ee)']],
    ['cite =exp[id: phrase.line_item] here', ['=exp[id: phrase.line_item]']],
    ['see #>target below', ['#>target']],
    ['fill $slot and ${host=mj}', ['$slot', '${host=mj}']],
    ['next ~[first_release], open ?[label]', ['~[first_release]', '?[label]']],
    ['subject &[cli] and ^seed[lexer]', ['&[cli]', '^seed[lexer]']],
    ['measure %style_hold, then !boon.', ['%style_hold', '!boon']],
    ['see @plan and @typescript-eslint/parser.', ['@plan', '@typescript-eslint/parser']],
    ['mounted at @root/sub/x.spw, then @scope/*', ['@root/sub/x.spw', '@scope']],
  ])('lexes the figures in %j', (body, figures) => {
    expect(figuresOf(body)).toEqual(figures)
  })

  it('keeps postfix marks, mid-word sigils, paths, versions and stray quotes as prose', () => {
    const prose = "what exist? door~ e.g. 2026.10.13-pre.1 ~/air ^9.39.4 me@host 50% # heading it's \"unbalanced"
    expect(figuresOf(prose)).toEqual([])
  })

  it('leaves a half-formed figure as prose', () => {
    expect(figuresOf('still read ~#lens( by regex.')).toEqual([])
    expect(figuresOf("ask ~[what's this] later")).toEqual([])
  })

  it('reproduces the line from its tokens', () => {
    const source = '>>[0] observe — baseline .[a](1234567) and ~"x.spw", done'
    expect(lex(source).tokens.map(t => t.value).join('')).toBe(source)
  })

  it('keeps undated line-start >> entries local so one missing date never degrades the file to prose', () => {
    const source = [
      '^"s"{',
      '  >>[2026-12-27] note — ok',
      '  >>measure — missing date',
      '  >>[2026-12-27] end — still here',
      '}',
    ].join('\n')

    const parsed = parse(source)
    expect(parsed.errors).toEqual([])
    expect(parsed.warnings).toEqual([])
    expect(parsed.completeness.complete).toBe(true)
    expect(parsed.completeness.proseFallback).toBe(false)

    const op = (parsed.ast!.expression as SequenceNode).expressions[0]!.terms[0] as OperationNode
    const bullets = op.body!.sequence.expressions.map(e => e.terms[0] as BulletNode)
    expect(bullets.map(b => b.type)).toEqual(['Bullet', 'Bullet', 'Bullet'])
    expect(bullets.map(b => b.marker.kind)).toEqual(['>>', '>>-undated', '>>'])
    expect(bullets[1]!.item.type).toBe('ProseChunk')
  })

  it('leaves bare >> on its own line as capsule closes and keeps << ... >> streams closing normally', () => {
    const bare = lex('>>').tokens.filter(t => t.type !== 'EOF')
    expect(bare.map(t => [t.type, t.value])).toEqual([
      ['CAPSULE_CLOSE', '>'],
      ['CAPSULE_CLOSE', '>'],
    ])

    const stream = parse('<<\n  a\n>>')
    expect(stream.errors).toEqual([])
    expect(stream.completeness.complete).toBe(true)
    expect((stream.ast!.expression as SequenceNode).expressions[0]!.terms[0]!.type).toBe('Stream')
  })
})
