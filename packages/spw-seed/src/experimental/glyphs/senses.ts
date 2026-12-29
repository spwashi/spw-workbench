/**
 * What each reader perceives of each glyph reading, measured on the readers as
 * they are. Glyph physics claims synesthesia holds when each glyph class keeps
 * one percept in every sense (docs/theory/spw/glyph-physics.spw ^["senses"]);
 * this census checks it against the readers, so a reader that drops a class
 * shows up as an empty cell rather than a claim.
 *
 * Each reading is placed in a probe line (a join between two parts of a body, a
 * bound around a word, an act before a name, a gap after an open brace) and
 * read by each reader, each standing for someone:
 *
 *   token  a machine: the lexer token holding the glyph, and whether the token
 *          is the glyph whole; a vacuum reading gives its gap class
 *   heard  a listener through a screen reader: how spokenLine says it, by name,
 *          as part of a word (folded into matter), as unread, or not at all
 *   clicks a listener of the pair voice: the clicks the glyph sounds
 *   rest   the same listener under =rests[gaps]: the rest a vacuum reading
 *          leaves before the next brace
 *   diff   a reviewer reading git's word diff: whether the glyph stays one word
 *
 * The census is a picture of today's readers, not a target: a test pins it, so
 * a change to any reader shows up there as a changed line.
 */

import { lex } from '../../lexer/lex'
import { multiCharacterMarks } from '../../lexer/word-pattern'
import { JOIN_MARKS } from '../../line/names'
import type { GapClass } from '../../types/gaps'
import { scanPairLabels } from '../pair-labels'
import { spokenLine, type SpokenRole } from '../spoken'
import { pairSound } from '../sound/pair-sound'
import { withRests } from '../sound/rests'
import { GLYPH_CLASSES, GLYPH_TABLE, type GlyphClass, type GlyphReading } from './classes'

export const GLYPH_SENSES_SCHEMA = 'spw.glyph-senses/1' as const

/**
 * How speech carries a glyph: by its own name, by a name that is not the table's
 * (misnamed), folded into a word (as matter), as unread text, or not at all.
 */
export type Heard = 'named' | 'misnamed' | 'as_matter' | 'unread' | 'silent'

export interface GlyphPercept {
  reading: GlyphReading
  probe: string
  /** Where the glyph stands in the probe. */
  at: number
  /** The lexer's token type at the glyph, or a vacuum reading's gap class. */
  token: string | null
  /** Whether that token is the glyph and nothing more. */
  whole: boolean
  heard: Heard
  /** What speech said there, if anything. */
  says: string | null
  clicks: number
  rest: GapClass | null
  /** Whether git's word diff keeps the glyph as one word; null for vacuum. */
  diff: boolean | null
}

const bond = new Set<string>(JOIN_MARKS)

/** A line that holds the reading where it reads as itself, and where in the line it stands. */
export function probeFor(reading: GlyphReading): { probe: string; at: number } {
  const g = reading.glyph
  switch (reading.class) {
    case 'matter':
      return g === '_' ? { probe: 'w{_}', at: 2 } : { probe: `w[${g}a${g}]`, at: 2 }
    case 'vacuum':
      return { probe: `w{${g}a}`, at: 2 }
    case 'act':
    case 'particle':
      return { probe: `${g}x`, at: 0 }
    case 'join':
      return bond.has(g)
        ? { probe: `a${g}b`, at: 1 }
        : g === '-'
          ? { probe: 'w{a - b}', at: 4 }
          : { probe: `w{a${g}b}`, at: 3 }
    case 'bound': {
      const pair = ['{}', '[]', '()', '<>'].find((p) => p.includes(g))!
      return { probe: `w${pair[0]}a${pair[1]}`, at: g === pair[0] ? 1 : 3 }
    }
  }
}

const NAMED: ReadonlySet<SpokenRole> = new Set(['mark', 'join', 'bond', 'slot', 'label', 'end', 'key', 'charge'])

/** How every reader perceives one reading. */
export function perceive(reading: GlyphReading): GlyphPercept {
  const { probe, at } = probeFor(reading)
  const lexed = lex(probe, { eventPolicy: 'none' })
  let token: string | null = null
  let whole = false
  if (reading.class === 'vacuum') {
    const gap = lexed.gaps.find((g) => g.span.start.offset === at)
    token = gap ? gap.class : null
    whole = gap?.raw === reading.glyph
  } else {
    const hit = lexed.tokens.find((t) => t.type !== 'EOF' && t.span.start.offset <= at && at < t.span.end.offset)
    token = hit?.type ?? null
    whole = hit?.value === reading.glyph
  }

  const spoken = spokenLine(probe)
  // A gap has no width: speech carries it only if a clause runs across it.
  const clause = spoken.clauses.find((c) => (reading.class === 'vacuum' ? c.start < at : c.start <= at) && at < c.end)
  const heard: Heard = !clause
    ? 'silent'
    : clause.role === 'unread'
      ? 'unread'
      : !NAMED.has(clause.role)
        ? 'as_matter'
        : reading.name && !clause.says.includes(reading.name)
          ? 'misnamed'
          : 'named'

  const sound = withRests(probe, pairSound(scanPairLabels(probe)))
  const clicks = sound.clicks.filter((c) => c.at === at).length
  const rest = reading.class === 'vacuum' ? (sound.clicks.find((c) => c.at > at)?.rest ?? null) : null
  const diff = reading.class === 'vacuum' ? null : reading.glyph.length === 1 || multiCharacterMarks().includes(reading.glyph)

  return { reading, probe, at, token, whole, heard, says: clause ? clause.says : null, clicks, rest, diff }
}

/** The census: every reading in the glyph table, perceived by every reader. */
export function glyphSenses(): GlyphPercept[] {
  return GLYPH_TABLE.map(perceive)
}

export interface SenseCoverage {
  class: GlyphClass
  readings: number
  /** Readings the lexer reads as a token of their own. */
  token: number
  /** Readings speech says by a name of their own. */
  named: number
  /** Readings that sound in the pair voice, as a click or a rest. */
  sounded: number
  /** Readings git's word diff keeps whole (vacuum excluded). */
  diff: number
}

/** Per class, how many of its readings each sense carries: where synesthesia holds, and where a sense drops a class. */
export function senseCoverage(percepts: readonly GlyphPercept[] = glyphSenses()): SenseCoverage[] {
  return GLYPH_CLASSES.map((cls) => {
    const of = percepts.filter((p) => p.reading.class === cls)
    return {
      class: cls,
      readings: of.length,
      token: of.filter((p) => p.whole).length,
      named: of.filter((p) => p.heard === 'named').length,
      sounded: of.filter((p) => p.clicks > 0 || p.rest !== null).length,
      diff: of.filter((p) => p.diff === true).length,
    }
  })
}

/** One line per percept, for a table a person reads and a test pins. */
export function perceptLine(p: GlyphPercept): string {
  const shown = p.reading.glyph === '' ? '∅' : JSON.stringify(p.reading.glyph).slice(1, -1)
  const token = `${p.token ?? '-'}${p.whole ? '' : '~part'}`
  const sound = p.rest ? `rest ${p.rest}` : `${p.clicks} click${p.clicks === 1 ? '' : 's'}`
  return `${shown} ${p.reading.class}/${p.reading.position}: token ${token}, heard ${p.heard}${p.says ? ` "${p.says}"` : ''}, ${sound}, diff ${p.diff === null ? '-' : p.diff ? 'whole' : 'split'}`
}
