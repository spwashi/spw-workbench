/**
 * Glyph classes (docs/theory/spw/glyph-physics.spw ^["classes"]), read from
 * the tables the lexer and the line reader already keep: every class's glyphs
 * come from where a reader learns them, so a mark the lexer learns arrives here
 * with its class, or a test names it as unclassified.
 *
 *   matter    what acts grip: the hole _ and quoted text
 *   vacuum    the gap between anchors, in the lexer's four gap classes
 *   act       an operator of one glyph, gripping right
 *   join      two hands: connectors, separators, the couple <> and the arrow =>
 *   bound     a pair gripping inward: the four pair slots' braces
 *   particle  the # nucleus with an aim (#> #: #!) or the ~# stance
 *
 * One glyph may read in more than one class. Its position decides, and each
 * reading says which: `.` before a name is the ground act and between two parts
 * the tight join; `~ ^ & @` before a name are acts and between two lines name a
 * bond. Glyph physics' taste is the law kept here: an overloaded glyph is
 * learnable when class and position decide its role, so no glyph has two
 * readings at one position, and no glyph is folded into one class when its
 * readers give it two.
 *
 * Experimental (spw.glyph-classes/1): a reading of the tables, not parser law.
 */

import { PARTICLE_AIMS } from '../../lexer/matchers/particles'
import { DEFAULT_CONNECTOR_MAP, DEFAULT_LEX_PROFILE, DEFAULT_OPERATOR_MAP } from '../../lexer/profiles'
import { BONDS, JOIN_MARKS, PAIRS, SEPARATORS, SLOT_NAMES, type PairKey } from '../../line/names'
import { GAP_CLASSES, type GapClass } from '../../types/gaps'
import { SPOKEN_NAMES } from '../spoken'

export const GLYPH_CLASSES_SCHEMA = 'spw.glyph-classes/1' as const

export const GLYPH_CLASSES = ['matter', 'vacuum', 'act', 'join', 'bound', 'particle'] as const
export type GlyphClass = (typeof GLYPH_CLASSES)[number]

/** Where a glyph stands, which is how it grips: right of it, both sides, inward as a pair, or nothing. */
export const GLYPH_POSITIONS = ['before', 'between', 'pair', 'alone', 'gap'] as const
export type GlyphPosition = (typeof GLYPH_POSITIONS)[number]

/** The table a reading was taken from. */
export type GlyphSource =
  | 'lexer.operators'
  | 'lexer.connectors'
  | 'lexer.extra_connectors'
  | 'lexer.arrow'
  | 'lexer.quotes'
  | 'lexer.hole'
  | 'lexer.particles'
  | 'lexer.stance'
  | 'lexer.gaps'
  | 'line.separators'
  | 'line.bonds'
  | 'line.pairs'

export interface GlyphReading {
  /** As written; a vacuum reading's glyph is the least text of its gap class ('' for tight). */
  glyph: string
  class: GlyphClass
  position: GlyphPosition
  /** The name a reader says it by, where a table names it. */
  name?: string
  from: GlyphSource
}

/** The text of each vacuum class at its least: no gap, a space, a newline, a blank line. */
export const VACUUM_TEXT: Readonly<Record<GapClass, string>> = Object.freeze({ tight: '', open: ' ', cadence: '\n', episode: '\n\n' })

const bondName = (mark: string): string | undefined => (BONDS as Readonly<Record<string, string>>)[mark]

function readTables(): GlyphReading[] {
  const out: GlyphReading[] = []
  const put = (glyph: string, cls: GlyphClass, position: GlyphPosition, from: GlyphSource, name?: string): void => {
    if (out.some((r) => r.glyph === glyph && r.class === cls && r.position === position)) return
    out.push(name ? { glyph, class: cls, position, name, from } : { glyph, class: cls, position, from })
  }

  put('_', 'matter', 'alone', 'lexer.hole', 'hole')
  for (const quote of DEFAULT_LEX_PROFILE.stringQuotes ?? []) put(quote, 'matter', 'pair', 'lexer.quotes', 'text')
  for (const gap of GAP_CLASSES) put(VACUUM_TEXT[gap], 'vacuum', 'gap', 'lexer.gaps', gap)

  for (const op of Object.keys(DEFAULT_OPERATOR_MAP)) {
    // An operator of one glyph grips right; <> is two bounds facing in, the couple, and joins its two sides.
    if (op.length === 1) put(op, 'act', 'before', 'lexer.operators', SPOKEN_NAMES.marks[op])
    else put(op, 'join', 'between', 'lexer.operators', op === '<>' ? 'couple' : undefined)
  }
  for (const sep of SEPARATORS) put(sep, 'join', 'between', 'line.separators', SPOKEN_NAMES.joins[sep])
  for (const mark of Object.keys(DEFAULT_CONNECTOR_MAP)) put(mark, 'join', 'between', 'lexer.connectors', SPOKEN_NAMES.joins[mark as keyof typeof SPOKEN_NAMES.joins])
  for (const mark of DEFAULT_LEX_PROFILE.extraConnectors ?? []) put(mark, 'join', 'between', 'lexer.extra_connectors')
  // The arrow matcher (lexer/matchers/patterns.ts) reads => on its own, outside the connector table.
  put('=>', 'join', 'between', 'lexer.arrow')
  for (const mark of JOIN_MARKS) put(mark, 'join', 'between', 'line.bonds', bondName(mark))

  for (const key of Object.keys(PAIRS) as PairKey[]) {
    const { open, close } = PAIRS[key]
    put(open, 'bound', 'pair', 'line.pairs', SLOT_NAMES[key].reader)
    put(close, 'bound', 'pair', 'line.pairs', SLOT_NAMES[key].reader)
  }

  for (const aim of PARTICLE_AIMS) put(`#${aim}`, 'particle', 'before', 'lexer.particles', SPOKEN_NAMES.marks[`#${aim}`])
  // The stance keeps its own matcher (matchAnnotation) until its binding migrates; glyph physics names it the field.
  put('~#', 'particle', 'before', 'lexer.stance', 'field')
  return out
}

/** Marks the lexer reads as one token that glyph physics gives no class yet, and why each is left so. */
export const UNCLASSIFIED: Readonly<Record<string, string>> = Object.freeze({
  '...': 'the spread: a run of grounds continued (glyph physics reads .. as a span), with no class named for it yet',
})

/** Every reading the tables give, matter first, then vacuum, acts, joins, bounds and particles. */
export const GLYPH_TABLE: readonly GlyphReading[] = Object.freeze(readTables())

/** Every reading of one glyph, one per position. */
export function glyphReadings(glyph: string): GlyphReading[] {
  return GLYPH_TABLE.filter((r) => r.glyph === glyph)
}

/** The class a glyph reads in where it stands, if the tables give it one there. */
export function glyphClassAt(glyph: string, position: GlyphPosition): GlyphClass | undefined {
  return GLYPH_TABLE.find((r) => r.glyph === glyph && r.position === position)?.class
}

/** The distinct glyphs of a class, in table order. */
export function glyphsOfClass(cls: GlyphClass): string[] {
  return [...new Set(GLYPH_TABLE.filter((r) => r.class === cls).map((r) => r.glyph))]
}
