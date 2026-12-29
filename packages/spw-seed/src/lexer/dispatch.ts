/**
 * Declarative First-Character Lexer Dispatch
 *
 * Replaces linear scanning across all token matchers with a profile-derived
 * first-character dispatch table. Every rule preserves the exact canonical
 * precedence order while making multi-matcher glyph overlaps (`#`, `~`, `.`,
 * `<`, `>`, `-`, `/`, `=`, `!`, `b`, `h`, `t`, `f`) explicit and inspectable.
 */

import type { LexProfile } from '../types'
import {
  type TokenMatcher,
  matchWhitespace,
  matchLineComment,
  matchHashLineProse,
  matchComparison,
  matchContainer,
  matchModifier,
  matchBoolean,
  matchAnnotation,
  matchApposition,
  matchParticle,
  createStringMatcher,
  matchNumber,
  matchHttpUrl,
  matchIdentifier,
  matchColon,
  matchComma,
  createOperatorMatcher,
  createConnectorMatcher,
  matchSpread,
  matchArrow,
  matchPhrase,
} from './matchers'
import { buildConnectorMap, buildOperatorMap, resolveLexProfile } from './profiles'

export interface LexDispatchRule {
  name: string
  matcher: TokenMatcher
  /** Leading characters that may trigger this rule, or `'whitespace'` for `/\s/`. */
  starts: ReadonlySet<string> | 'whitespace'
  /** Contextual guard checked by tokenize() before running this rule. */
  guard?: 'notHashStage'
}

export interface LexerDispatchTable {
  profileId: string
  /** Ordered rules for each known leading character. */
  byChar: ReadonlyMap<string, readonly LexDispatchRule[]>
  /** Fallback rule for non-ASCII whitespace matched by `/\s/`. */
  whitespaceRule: LexDispatchRule
  /** Canonical precedence-ordered rule list for this profile. */
  rules: readonly LexDispatchRule[]
}

export interface LexDispatchEntry {
  char: string
  rules: string[]
  /** True when more than one rule competes on this leading character. */
  ambiguous: boolean
}

const ASCII_WHITESPACE = new Set([' ', '\t', '\n', '\r', '\f', '\v'])
const DIGITS = new Set(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'])
const IDENT_STARTS = new Set([
  ...'abcdefghijklmnopqrstuvwxyz',
  ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  '_',
])
const CONTAINER_STARTS = new Set(['(', ')', '[', ']', '{', '}', '<', '>'])
const COMPARISON_STARTS = new Set(['=', '!', '<', '>'])

const dispatchCache = new WeakMap<LexProfile, LexerDispatchTable>()

function leadingChars(keys: Iterable<string>): Set<string> {
  const chars = new Set<string>()
  for (const key of keys) {
    if (key.length > 0) chars.add(key[0]!)
  }
  return chars
}

/**
 * Build (or retrieve cached) first-character dispatch table for a `LexProfile`.
 * Filtering the canonical ordered rule list per character guarantees identical
 * precedence to a linear scan for any built-in or custom profile.
 */
export function buildLexerDispatch(profile?: LexProfile | string): LexerDispatchTable {
  const resolved = resolveLexProfile(profile)
  const cached = dispatchCache.get(resolved)
  if (cached) return cached

  const operatorMap = buildOperatorMap(resolved)
  const connectorMap = buildConnectorMap(resolved)
  const stringQuotes = resolved.stringQuotes ?? ['"', "'"]

  const whitespaceRule: LexDispatchRule = {
    name: 'whitespace',
    matcher: matchWhitespace,
    starts: 'whitespace',
  }

  // Canonical precedence order (dead `matchDot` stub intentionally omitted).
  const rules: LexDispatchRule[] = [
    whitespaceRule,
    { name: 'lineComment', matcher: matchLineComment, starts: new Set(['/']) },
    { name: 'hashLineProse', matcher: matchHashLineProse, starts: new Set(['#']), guard: 'notHashStage' },
    { name: 'spread', matcher: matchSpread, starts: new Set(['.']) },
    { name: 'connector', matcher: createConnectorMatcher(connectorMap), starts: leadingChars(Object.keys(connectorMap)) },
    ...(resolved.comparisonDigraphs
      ? [{ name: 'comparison', matcher: matchComparison, starts: COMPARISON_STARTS }]
      : []),
    { name: 'arrow', matcher: matchArrow, starts: new Set(['=']) },
    { name: 'particle', matcher: matchParticle, starts: new Set(['#']) },
    { name: 'operator', matcher: createOperatorMatcher(operatorMap), starts: leadingChars(Object.keys(operatorMap)) },
    { name: 'container', matcher: matchContainer, starts: CONTAINER_STARTS },
    { name: 'modifier', matcher: matchModifier, starts: new Set(['b', 'h']) },
    { name: 'boolean', matcher: matchBoolean, starts: new Set(['t', 'f']) },
    { name: 'apposition', matcher: matchApposition, starts: new Set(['~']) },
    { name: 'annotation', matcher: matchAnnotation, starts: new Set(['~']) },
    { name: 'string', matcher: createStringMatcher(stringQuotes), starts: leadingChars(stringQuotes) },
    { name: 'number', matcher: matchNumber, starts: new Set([...DIGITS, '-', '+']) },
    { name: 'phrase', matcher: matchPhrase, starts: new Set(['`']) },
    { name: 'httpUrl', matcher: matchHttpUrl, starts: new Set(['h', 'H']) },
    { name: 'identifier', matcher: matchIdentifier, starts: IDENT_STARTS },
    { name: 'colon', matcher: matchColon, starts: new Set([':']) },
    { name: 'comma', matcher: matchComma, starts: new Set([',']) },
  ]

  const allChars = new Set<string>(ASCII_WHITESPACE)
  for (const rule of rules) {
    if (rule.starts === 'whitespace') continue
    for (const ch of rule.starts) allChars.add(ch)
  }

  const byChar = new Map<string, readonly LexDispatchRule[]>()
  for (const ch of allChars) {
    const candidates: LexDispatchRule[] = []
    for (const rule of rules) {
      if (rule.starts === 'whitespace') {
        if (ASCII_WHITESPACE.has(ch)) candidates.push(rule)
      } else if (rule.starts.has(ch)) {
        candidates.push(rule)
      }
    }
    byChar.set(ch, candidates)
  }

  const table: LexerDispatchTable = {
    profileId: resolved.id,
    byChar,
    whitespaceRule,
    rules,
  }
  dispatchCache.set(resolved, table)
  return table
}

/**
 * Introspect the first-character dispatch table for lexer design & debugging.
 * Lists every mapped leading character with its ordered candidate rules and
 * whether multiple rules compete on that character.
 */
export function describeLexerDispatch(profile?: LexProfile | string): LexDispatchEntry[] {
  const table = buildLexerDispatch(profile)
  return [...table.byChar.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([char, rules]) => ({
      char,
      rules: rules.map(r => r.name),
      ambiguous: rules.length > 1,
    }))
}
