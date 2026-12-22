/**
 * A rule that fails leaves the cursor where it found it. Every grammar rule is
 * wrapped by `named`, so the law is kept in one place and checked here on the
 * rule trace: a failed exit stands where its enter stood.
 */
import { describe, expect, it } from 'vitest'
import { parse } from '../parser'
import type { ParseEvent } from '../types'
import { lex } from '../lexer/lex'
import { advance, createTokenStream, current } from './stream'
import { named } from './utilities'
import type { Parser } from './index'

describe('named puts the cursor back when its rule fails', () => {
  const eatsTwoThenFails: Parser<never> = function* (stream) {
    yield* []
    advance(stream)
    advance(stream)
    return { success: false, consumed: 0 }
  }
  const eatsTwo: Parser<string> = function* (stream) {
    yield* []
    advance(stream)
    advance(stream)
    return { success: true, value: 'two', consumed: 2 }
  }

  it.each([true, false])('with a rule trace kept: %s', (trace) => {
    const stream = createTokenStream(lex('a b c').tokens.filter(token => token.type !== 'WHITESPACE'), 'low', trace)
    advance(stream)
    expect([...named('fails', eatsTwoThenFails)(stream, 0)].length > 0).toBe(trace)
    expect(current(stream).value).toBe('b')
    expect(stream.furthest).toBe(3)
    for (const _ of named('reads', eatsTwo)(stream, 0));
    expect(current(stream).type).toBe('EOF')
  })
})

/** Failed exits that do not stand where their rule was entered. */
function strays(source: string): string[] {
  const open: ParseEvent[] = []
  const found: string[] = []
  for (const event of parse(source, { eventPolicy: 'trace' }).events) {
    if (event.type === 'enter') open.push(event)
    if (event.type !== 'exit') continue
    const entered = open.pop()!
    if ((event.data as { success?: boolean }).success === false && event.position.offset !== entered.position.offset) {
      found.push(`${event.rule} entered at ${entered.position.offset}, left at ${event.position.offset}`)
    }
  }
  return found
}

describe('no rule in the grammar strays when it fails', () => {
  it.each([
    '{ a(one, b }',
    '{ a[one, b }',
    '<a[b>',
    '<a{b>',
    '?(a[b){ c }',
    '~<a[b>',
    '{ boon maya@cut[one }',
    '?match[a[b]{ x => y }',
    '~<../vibes/index.spw> and ~<name>',
    '^"setup"[ a | b, c: 1 ]{ ~#note "x" ; << a ; b >> }',
    '#"notes"[ — b ]\n.. a: "x"\n@location: docs/\n',
  ])('%j', source => {
    expect(strays(source)).toEqual([])
  })
})
