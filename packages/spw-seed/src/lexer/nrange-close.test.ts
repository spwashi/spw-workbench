/**
 * By default `((` and `))` lex as plain nested `(` and `)`, matching `[[` and
 * `{{`. Fused n-range delimiters are opt-in (`profile: 'nrange'` /
 * `{ nrangeDelimiters: true }`), where `))` still closes an n-range only while
 * one is open.
 */
import { describe, expect, it } from 'vitest'
import { parse } from '../parser'
import { lex } from './lex'
import { readLine } from '../line/read'
import { scan } from '../lite/scan'

const closes = (text: string, profile?: string) =>
  lex(text, { profile, eventPolicy: 'none' }).tokens
    .filter((t) => t.type === 'CONTAINER_CLOSE' || t.type === 'NRANGE_CLOSE')
    .map((t) => t.value)

describe('doubled parens', () => {
  it('lex as plain nested scopes by default, matching [[ and {{', () => {
    expect(closes('x(a(b))')).toEqual([')', ')'])
    expect(closes('f((a))')).toEqual([')', ')'])
    expect(closes('O((V + E) log V)')).toEqual([')', ')'])
    expect(parse('x(a(b))').completeness?.complete).toBe(true)
    expect(parse('p[(a/(b))]').completeness?.complete).toBe(true)
    expect(parse('O((V + E) log V)').completeness?.complete).toBe(true)
    expect(parse('O((V + E) log V)').completeness?.proseFallback).toBe(false)
  })

  it('fuse as n-range delimiters only under the opt-in nrange profile', () => {
    expect(closes('f((a))', 'nrange')).toEqual(['))'])
    expect(closes('x( ((a)) )', 'nrange')).toEqual(['))', ')'])
    expect(closes('x(a(b))', 'nrange')).toEqual([')', ')'])
    expect(parse('f((a))', { lexProfile: 'nrange' }).completeness?.complete).toBe(true)
  })

  it('reads the same way in the slot reader and its scanner', () => {
    expect(readLine('p[(a(b))]')).toMatchObject({ whole: true, slots: { mode: { text: '(a(b))' } } })
    expect(scan('x(a(b))').filter((t) => t.kind === 'close').map((t) => t.bound)).toEqual(['scope', 'scope'])
    expect(scan('f((a))').filter((t) => t.kind === 'close').map((t) => t.bound)).toEqual(['scope', 'scope'])
    expect(scan('O((V + E) log V)').filter((t) => t.kind === 'open').map((t) => t.bound)).toEqual(['scope', 'scope'])
    expect(scan('f((a))', { nrangeDelimiters: true }).filter((t) => t.kind === 'close').map((t) => t.bound)).toEqual(['nrange'])
  })
})
