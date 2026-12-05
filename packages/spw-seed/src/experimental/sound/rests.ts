/**
 * Rests from the source's spacing. Glyph physics reads space and newline as the
 * vacuum class, and its senses table gives vacuum one percept in sound:
 * "silence between: a gap is a rest as long as the gap" (docs/theory/spw/
 * glyph-physics.spw ^["senses"]). Until this, every click was set apart by one
 * fixed gap, so a pair written on one line and a pair split by a blank line
 * sounded alike: the spacing dimension collapsed with no reason given.
 *
 * Each click carries the strongest vacuum the source crosses since the brace
 * before it, in the lexer's own gap classes (lexer/gaps.ts: tight, open,
 * cadence, episode), and a renderer under =rests[gaps] scales its gap by that
 * class. Each class doubles the rest of the one below it, as a pause grows
 * with the boundary it marks (a word, a phrase, an utterance, a paragraph) and
 * as glyph physics reads doubling: the same relation with more of it.
 *
 * Off by default: =rests[even] is the sound the owner first heard.
 */

import { lex } from '../../lexer/lex'
import { GAP_CLASSES, type GapClass } from '../../types/gaps'
import type { PairSound } from './pair-sound'

/** How many of the renderer's gap each vacuum class rests for: each class doubles the one below. */
export const REST_SCALE: Readonly<Record<GapClass, number>> = Object.freeze({ tight: 0.5, open: 1, cadence: 2, episode: 4 })

/**
 * For each offset, the strongest gap class the source crosses since the offset
 * before it (from the start of the text for the first). Offsets in order.
 */
export function restsBetween(source: string, offsets: readonly number[]): GapClass[] {
  const gaps = lex(source, { eventPolicy: 'none' }).gaps
  const rank = (c: GapClass): number => GAP_CLASSES.indexOf(c)
  let from = -1
  return offsets.map((at) => {
    let strongest: GapClass = 'tight'
    for (const gap of gaps) {
      // A gap counts when it lies between the two braces, partly or whole.
      if (gap.span.start.offset < at && gap.span.end.offset > from && rank(gap.class) > rank(strongest)) strongest = gap.class
    }
    from = at
    return strongest
  })
}

/** The sound with each click carrying the rest before it, read from the text it was scanned from. */
export function withRests(source: string, sound: PairSound): PairSound {
  const rests = restsBetween(source, sound.clicks.map((click) => click.at))
  return { ...sound, clicks: sound.clicks.map((click, i) => ({ ...click, rest: rests[i] })) }
}
