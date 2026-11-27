/**
 * Detect Spw dialect markers from source text (header / pragma).
 * Path-based defaults live in syntax-stack.ts.
 */

import {
  DEFAULT_DIALECT,
  DIALECT_IDS,
  type DialectDetection,
  type DialectId,
} from './types'

/** Match @profile:Spw.b or @profile:Spw.b~#[flags] inside seed / free text. */
const PROFILE_AT = /@profile\s*:\s*(Spw\.[blmxqfpt])\b/i

/** Match a file-level @dialect:Spw.l pragma, never an indented example. */
const DIALECT_AT = /^@dialect\s*:\s*(Spw\.[blmxqfpt])\b/im

/** Match a file-level #:dialect Spw.q pragma, never an indented example. */
const DIALECT_PRAGMA = /^#:\s*dialect\b[^\n]*?(Spw\.[blmxqfpt])\b/im

/** Match a standalone file-level @profile declaration outside a seed header. */
const PROFILE_LINE = /^@profile\s*:\s*(Spw\.[blmxqfpt])\b/im

/** Match ^seed[… @profile:Spw.b …] on early lines */
const SEED_HEAD = /^\s*\^seed\[[^\]]{0,400}\]/m

const ALLOWED = new Set<string>(DIALECT_IDS.map(d => d.toLowerCase()))

function normalizeDialectId(raw: string): DialectId | undefined {
  const key = raw.trim()
  // Preserve Spw.X casing
  const canon = DIALECT_IDS.find(d => d.toLowerCase() === key.toLowerCase())
  return canon
}

/**
 * Detect dialect from source. Header/pragma win; else default Spw.b.
 * Does not consult filesystem paths — use resolveSurfaceProfile for stacks.
 */
export function detectDialect(source: string): DialectDetection {
  const head = source.slice(0, Math.min(source.length, 4096))

  // Prefer explicit @dialect
  const dAt = DIALECT_AT.exec(head)
  if (dAt?.[1]) {
    const id = normalizeDialectId(dAt[1])
    if (id) {
      return {
        id,
        source: 'pragma',
        raw: dAt[0],
        spanHint: { start: dAt.index, end: dAt.index + dAt[0].length },
      }
    }
  }

  const pragma = DIALECT_PRAGMA.exec(head)
  if (pragma?.[1]) {
    const id = normalizeDialectId(pragma[1])
    if (id) {
      return {
        id,
        source: 'pragma',
        raw: pragma[0],
        spanHint: { start: pragma.index, end: pragma.index + pragma[0].length },
      }
    }
  }

  // @profile:Spw.* (seed header or free)
  const seed = SEED_HEAD.exec(head)
  const searchIn = seed ? seed[0]! : head
  const searchBase = seed ? seed.index : 0
  const pAt = PROFILE_AT.exec(searchIn)
  if (pAt?.[1]) {
    const id = normalizeDialectId(pAt[1])
    if (id) {
      const start = searchBase + pAt.index
      return {
        id,
        source: 'header',
        raw: pAt[0],
        spanHint: { start, end: start + pAt[0].length },
      }
    }
  }

  // Standalone profile pragma (fallback). Requiring column zero keeps examples,
  // quoted instructions, and nested payloads from retuning the whole surface.
  const any = PROFILE_LINE.exec(head)
  if (any?.[1]) {
    const id = normalizeDialectId(any[1])
    if (id) {
      return {
        id,
        source: 'header',
        raw: any[0],
        spanHint: { start: any.index, end: any.index + any[0].length },
      }
    }
  }

  return { id: DEFAULT_DIALECT, source: 'default' }
}

/** True when string is a known DialectId. */
export function isDialectId(value: string): value is DialectId {
  return ALLOWED.has(value.toLowerCase())
}

/** Fold layout in line and query dialects while preserving quoted payloads verbatim. */
export function applyDialectPreprocess(
  source: string,
  dialect: DialectId,
  newlineAsSpace: boolean,
): string {
  if (!newlineAsSpace || (dialect !== 'Spw.l' && dialect !== 'Spw.q')) return source
  let result = ''
  let quote = ''
  let pendingSpace = false
  let lineStart = true
  for (let i = 0; i < source.length; i++) {
    const ch = source[i]!
    if (quote) {
      result += ch
      if (ch === '\\' && i + 1 < source.length) result += source[++i]
      else if (ch === quote) quote = ''
      continue
    }
    if (/[ \t\r\n]/.test(ch)) {
      pendingSpace = true
      if (ch === '\r' || ch === '\n') lineStart = true
      continue
    }
    const next = source[i + 1] ?? ''
    const hashComment = ch === '#' && (!next || /\s/.test(next) || (lineStart && /[=─━═-]/.test(next)))
    if (hashComment || (ch === '/' && next === '/')) {
      while (i + 1 < source.length && !/[\r\n]/.test(source[i + 1]!)) i++
      continue
    }
    if (pendingSpace && result) result += ' '
    pendingSpace = false
    lineStart = false
    if (ch === '"' || ch === '`' || (ch === "'" && !/\w/.test(source[i - 1] ?? ''))) quote = ch
    result += ch
  }
  return result + '\n'
}
