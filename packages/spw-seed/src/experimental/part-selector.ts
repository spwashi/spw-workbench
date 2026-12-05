/**
 * Selectors and key-path codecs for partial compilation (spw.partial-compile/1).
 *
 *   foo     found    lex        its key, kind, line and span; nothing inside read
 *   foo{    opened   parse      its direct parts named, their contents unread
 *   foo.}   body     semantic   what it holds, read whole into plain data, with a hash of its text
 *   foo.]   mode     semantic   what holds it so: head, operator, label, head frame, ~# notes
 *   foo.)   scene    pragmatic  where it stands: holders, #> anchor above it, what is beside it
 *   foo.>   concept  pragmatic  what it refers to: written references resolved where this surface answers
 *
 * Pure string/type module — never imports the parser. Browser-safe.
 */

import { PAIRS, type PairKey } from '../line/names'

export const PARTIAL_COMPILE_SCHEMA = 'spw.partial-compile/1' as const

export const PART_PHASES = ['lex', 'parse', 'semantic', 'pragmatic'] as const
export type PartPhase = (typeof PART_PHASES)[number]

export type PartReading = 'found' | 'opened' | PairKey

/** What a selector writes after its path for each reading, and the phase it reads to; a slot's close is its pair's. */
export const PART_READINGS: Readonly<Record<PartReading, { suffix: string; phase: PartPhase }>> = Object.freeze({
  found: { suffix: '', phase: 'lex' },
  opened: { suffix: '{', phase: 'parse' },
  body: { suffix: `.${PAIRS.body.close}`, phase: 'semantic' },
  mode: { suffix: `.${PAIRS.mode.close}`, phase: 'semantic' },
  scene: { suffix: `.${PAIRS.scene.close}`, phase: 'pragmatic' },
  concept: { suffix: `.${PAIRS.concept.close}`, phase: 'pragmatic' },
})

/** Longest suffix first, so foo.} is never read as foo. then a stray close. */
const BY_SUFFIX = (Object.keys(PART_READINGS) as PartReading[]).sort(
  (a, b) => PART_READINGS[b].suffix.length - PART_READINGS[a].suffix.length,
)

/** A container's slot (body { }, mode [ ], scene ( )), or a field. */
export type PartKind = PairKey | 'field'

/** Infer the reading from a literal selector string when known at compile time. */
export type SelectorReading<S extends string> =
  string extends S ? PartReading
    : S extends `${string}.}` ? 'body'
    : S extends `${string}.]` ? 'mode'
    : S extends `${string}.)` ? 'scene'
    : S extends `${string}.>` ? 'concept'
    : S extends `${string}{` ? 'opened'
    : 'found'

export interface PartSelector<R extends PartReading = PartReading> {
  /** Key segments the part's key must end with. */
  path: string[]
  reading: R
  phase: PartPhase
  /** The selector as written back: path joined by '.', then the reading's suffix. */
  text: string
}

export const KEY_SEGMENT = /^(?:~#)?[A-Za-z_][A-Za-z0-9_-]*(?:\[\d+\])*$/
const PIECE = /^"(?:[^"\\]|\\.)*"(?:\[\d+\])*|^[^."]+/

/** A part name as key segments: a dotted name splits on its dots, a name that is not a word is quoted. */
export function segmentsOf(name: string): string[] {
  const dotted = name.split('.')
  return dotted.every((s) => KEY_SEGMENT.test(s)) ? dotted : [JSON.stringify(name)]
}

/** A key or a selector's path, read into its segments; null when a piece is not a segment. */
export function splitPath(text: string): string[] | null {
  const path: string[] = []
  let at = 0
  while (at < text.length) {
    const piece = PIECE.exec(text.slice(at))?.[0]
    if (!piece) return null
    if (piece.startsWith('"')) {
      const indices = /(\[\d+\])*$/.exec(piece)![0]
      let name: unknown
      try {
        name = JSON.parse(piece.slice(0, piece.length - indices.length))
      } catch {
        return null
      }
      if (typeof name !== 'string' || !name) return null
      path.push(JSON.stringify(name) + indices)
    } else if (KEY_SEGMENT.test(piece)) {
      path.push(piece)
    } else {
      return null
    }
    at += piece.length
    if (at === text.length) break
    if (text[at] !== '.' || at + 1 === text.length) return null
    at += 1
  }
  return path.length ? path : null
}

/** True when `segments` ends with `path`. */
export function segmentsEndWith(segments: readonly string[], path: readonly string[]): boolean {
  if (path.length > segments.length) return false
  const offset = segments.length - path.length
  for (let i = 0; i < path.length; i++) {
    if (segments[offset + i] !== path[i]) return false
  }
  return true
}

/** The name a key segment was written as: quotes and occurrence indices off. */
export function writtenName(segment: string): string {
  const bare = segment.replace(/(\[\d+\])+$/, '')
  return bare.startsWith('"') ? (JSON.parse(bare) as string) : bare
}

/** Read foo, foo{, foo.}, foo.], foo.) or foo.>, with a dotted path; null when it is none of them. */
export function parsePartSelector<S extends string>(text: S): PartSelector<SelectorReading<S>> | null {
  const written = text.trim()
  const reading = BY_SUFFIX.find((r) => written.endsWith(PART_READINGS[r].suffix))!
  const path = splitPath(written.slice(0, written.length - PART_READINGS[reading].suffix.length))
  return path
    ? {
        path,
        reading: reading as SelectorReading<S>,
        phase: PART_READINGS[reading].phase,
        text: partSelector(path.join('.'), reading),
      }
    : null
}

/** The selector that reads the part with this key this way. */
export function partSelector(key: string, reading: PartReading): string {
  return `${key}${PART_READINGS[reading].suffix}`
}
