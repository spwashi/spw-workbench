/**
 * spw glyphs — every glyph reading the lexer's and line reader's tables give,
 * with what each reader perceives of it (seed's glyph census).
 *
 * A person reads the table; a host or an agent reads --json. Experimental
 * (spw.glyph-classes/1, spw.glyph-senses/1): the classes are glyph physics'
 * reading, and the census is today's readers, not a target.
 */

import {
  GLYPH_CLASSES,
  GLYPH_SENSES_SCHEMA,
  UNCLASSIFIED,
  glyphSenses,
  perceptLine,
  senseCoverage,
  type GlyphClass,
} from '@spwashi/spw-seed'
import { formatJsonEnvelope } from './envelope'
import { printHelpPage } from './help'
import { splitArgs } from './line-input'
import { formatTable, meta } from './view'

export function printGlyphsHelp(): void {
  printHelpPage({
    title: 'Spw Glyphs — each glyph reading and what each reader perceives of it',
    usage: ['spw glyphs', 'spw glyphs --class join', "spw glyphs --glyph '.'", 'spw glyphs --coverage', 'spw glyphs --json'],
    sections: [
      {
        title: 'Flags',
        lines: [
          `--class <class>     Only one class: ${GLYPH_CLASSES.join(', ')}`,
          '--glyph <glyph>     Only the readings of one glyph, one per position',
          '--coverage          Per class, how many readings each sense carries',
          '--json              The readings and their percepts, with the coverage',
        ],
      },
      {
        title: 'Senses',
        lines: [
          'token   the lexer token holding the glyph (~part when the token holds more than the glyph)',
          'heard   how spokenLine says it: named, misnamed, as matter (folded into a word), unread, or silent',
          'sound   clicks in the pair voice, or the rest a gap leaves under =rests[gaps]',
          'diff    whether git word diff keeps the glyph as one word',
        ],
      },
      {
        title: 'Notes',
        lines: [
          'Classes are glyph physics\' (docs/theory/spw/glyph-physics.spw ^["classes"]): matter, vacuum, act, join, bound, particle.',
          'A glyph read in two classes reads in each at a different position; the table never folds it into one.',
        ],
      },
    ],
  })
}

export async function runSpwGlyphsCli(args: string[]): Promise<void> {
  const split = splitArgs(args)
  const only = split.values.get('--class') as GlyphClass | undefined
  if (only && !GLYPH_CLASSES.includes(only)) throw new Error(`spw glyphs: --class must be one of ${GLYPH_CLASSES.join(', ')}`)
  const glyph = split.values.get('--glyph')
  const all = glyphSenses()
  const percepts = all.filter((p) => (!only || p.reading.class === only) && (glyph === undefined || p.reading.glyph === glyph))
  const coverage = senseCoverage(all)

  if (split.switches.has('--json')) {
    console.log(
      formatJsonEnvelope(
        'glyphs',
        { percepts, coverage, unclassified: UNCLASSIFIED },
        { schema: GLYPH_SENSES_SCHEMA, readings: percepts.length },
      ),
    )
    return
  }

  if (split.switches.has('--coverage')) {
    meta(`# spw glyphs --coverage  readings=${all.length}`)
    console.log(
      formatTable(
        ['class', 'readings', 'token', 'named', 'sounded', 'diff'],
        coverage.map((c) => [c.class, String(c.readings), String(c.token), String(c.named), String(c.sounded), String(c.diff)]),
      ),
    )
    return
  }

  meta(`# spw glyphs  readings=${percepts.length}${only ? `  class=${only}` : ''}`)
  for (const p of percepts) console.log(perceptLine(p))
  if (!only && glyph === undefined) for (const [mark, why] of Object.entries(UNCLASSIFIED)) console.log(`${mark} unclassified: ${why}`)
}
