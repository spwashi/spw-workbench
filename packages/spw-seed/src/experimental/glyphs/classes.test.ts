/**
 * Glyph classes held to two sides: the theory that names them and the lexer
 * that reads them. The laws: each class's glyphs are the ones glyph physics
 * lists, every mark the lexer's tables hold has a reading or a stated reason
 * it has none, and no glyph reads two ways at one position.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { PARTICLE_AIMS } from '../../lexer/matchers/particles'
import { DEFAULT_CONNECTOR_MAP, DEFAULT_LEX_PROFILE, DEFAULT_OPERATOR_MAP } from '../../lexer/profiles'
import { lex } from '../../lexer/lex'
import { multiCharacterMarks } from '../../lexer/word-pattern'
import { GAP_CLASSES } from '../../types/gaps'
import { ACT_MARKS } from '../pivots'
import { GLYPH_TABLE, UNCLASSIFIED, VACUUM_TEXT, glyphClassAt, glyphReadings, glyphsOfClass, type GlyphClass } from './classes'

const GLYPH_PHYSICS = fileURLToPath(new URL('../../../../../docs/theory/spw/glyph-physics.spw', import.meta.url))

/** The glyphs glyph physics lists for a class: `acts: .{ glyphs: `! ^ ~` …`. */
function theoryGlyphs(field: string): string[] {
  const line = readFileSync(GLYPH_PHYSICS, 'utf8').split('\n').find((l) => l.startsWith(` ${field}: .{ glyphs: \``))
  if (!line) throw new Error(`glyph-physics.spw lists no glyphs for ${field}`)
  return line.slice(line.indexOf('`') + 1, line.indexOf('`', line.indexOf('`') + 1)).split(' ').filter(Boolean)
}

/** A class's glyphs at the position glyph physics reads them in: the first reading each glyph has. */
const firstOfClass = (cls: GlyphClass): string[] => glyphsOfClass(cls).filter((g) => glyphReadings(g)[0]!.class === cls)

describe('glyph classes', () => {
  it('holds the glyphs glyph physics lists for acts, joins, bounds and particles', () => {
    expect(new Set(glyphsOfClass('act'))).toEqual(new Set(theoryGlyphs('acts')))
    // The pivot reader keeps its own list of acts, in the order a host's turns fall back to; it is the same twelve.
    expect([...ACT_MARKS]).toEqual(glyphsOfClass('act'))
    expect(new Set(glyphsOfClass('bound'))).toEqual(new Set(theoryGlyphs('bounds')))
    expect(new Set(glyphsOfClass('particle'))).toEqual(new Set(theoryGlyphs('particles')))
    // The joins it lists are the glyphs whose first reading is a join, less extraConnectors (connectors the theory has not classed).
    const extraJoins = new Set(DEFAULT_LEX_PROFILE.extraConnectors ?? [])
    expect(new Set(firstOfClass('join').filter((g) => !extraJoins.has(g)))).toEqual(new Set(theoryGlyphs('joins')))
  })

  it('reads a glyph in two classes only at two positions: the overloads, each one a reading of its own', () => {
    for (const r of GLYPH_TABLE) {
      expect(GLYPH_TABLE.filter((o) => o.glyph === r.glyph && o.position === r.position), `${r.glyph} ${r.position}`).toHaveLength(1)
    }
    const overloaded = [...new Set(GLYPH_TABLE.map((r) => r.glyph))].filter((g) => glyphReadings(g).length > 1)
    expect(overloaded.map((g) => `${g} ${glyphReadings(g).map((r) => `${r.class}/${r.position} ${r.name}`).join(', ')}`)).toEqual([
      '^ act/before ascension, join/between ascension',
      '~ act/before potential, join/between potential',
      '@ act/before perspective, join/between perspective',
      '. act/before ground, join/between tight',
      '& act/before subject, join/between subject',
    ])
    expect(glyphClassAt('.', 'between')).toBe('join')
    expect(glyphClassAt('.', 'before')).toBe('act')
  })

  it('gives every mark in the lexer tables a reading, or says why it has none', () => {
    const lexerMarks = [
      ...Object.keys(DEFAULT_OPERATOR_MAP),
      ...Object.keys(DEFAULT_CONNECTOR_MAP),
      ...(DEFAULT_LEX_PROFILE.extraConnectors ?? []),
      ...[...PARTICLE_AIMS].map((aim) => `#${aim}`),
      ...multiCharacterMarks(),
    ]
    const missing = [...new Set(lexerMarks)].filter((m) => glyphReadings(m).length === 0)
    expect(missing).toEqual(Object.keys(UNCLASSIFIED))
    // A multi-character glyph is one token for the lexer, and one word for git's word diff.
    for (const glyph of new Set(GLYPH_TABLE.map((r) => r.glyph))) {
      if (glyph.length < 2 || /\s/.test(glyph)) continue
      expect(multiCharacterMarks(), glyph).toContain(glyph)
    }
  })

  it('reads vacuum as the lexer classes its gaps', () => {
    for (const gap of GAP_CLASSES) {
      const between = lex(`a,${VACUUM_TEXT[gap]}b`, { eventPolicy: 'none' }).gaps.at(-1)!
      expect(between.class, gap).toBe(gap)
    }
  })
})
