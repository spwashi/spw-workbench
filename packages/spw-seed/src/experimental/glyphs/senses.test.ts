/**
 * The glyph census pinned: what today's readers perceive of every glyph
 * reading. It is a picture, not a target. A change to the lexer, to speech, to
 * the pair voice or to the diff word pattern shows up here as a changed line,
 * and the change says which sense gained or lost a class.
 *
 * What it shows on 2026-12-05, by sense:
 * - speech names every act and the four separators, and folds the other joins
 *   (.. -> || | / + =>) into the words beside them; <> and the hole _ are
 *   left unread; ~# is said as two acts, not as the field stance
 * - the lexer keeps a.b as one name, and reads a->b as a, the arrow, b (until
 *   2026-12-05 it read a- then a capsule close)
 * - the pair voice clicks { [ ( and never < >; vacuum sounds only as rests
 * - speech keeps a single-quoted string's quotes and drops a double-quoted one's
 */
import { describe, expect, it } from 'vitest'
import { GLYPH_TABLE } from './classes'
import { glyphSenses, perceptLine, probeFor, senseCoverage } from './senses'

describe('glyph senses', () => {
  it('perceives every reading in the table, in a probe that holds it where it reads as itself', () => {
    const percepts = glyphSenses()
    expect(percepts).toHaveLength(GLYPH_TABLE.length)
    for (const p of percepts) {
      const { probe, at } = probeFor(p.reading)
      if (p.reading.class !== 'vacuum') expect(probe.slice(at, at + p.reading.glyph.length), probe).toBe(p.reading.glyph)
    }
  })

  it('reads today as pinned', () => {
    expect(glyphSenses().map(perceptLine)).toEqual([
      '_ matter/alone: token HOLE, heard unread "unread _", 0 clicks, diff whole',
      '\\" matter/pair: token STRING~part, heard as_matter "a", 0 clicks, diff whole',
      '\' matter/pair: token STRING~part, heard as_matter "\'a\'", 0 clicks, diff whole',
      '∅ vacuum/gap: token tight, heard silent, rest tight, diff -',
      '  vacuum/gap: token open, heard silent, rest open, diff -',
      '\\n vacuum/gap: token cadence, heard silent, rest cadence, diff -',
      '\\n\\n vacuum/gap: token episode, heard silent, rest episode, diff -',
      '! act/before: token OPERATOR, heard named "action", 0 clicks, diff whole',
      '^ act/before: token OPERATOR, heard named "ascension", 0 clicks, diff whole',
      '~ act/before: token OPERATOR, heard named "potential", 0 clicks, diff whole',
      '? act/before: token OPERATOR, heard named "wonder", 0 clicks, diff whole',
      '* act/before: token OPERATOR, heard named "value", 0 clicks, diff whole',
      '= act/before: token OPERATOR, heard named "configuration", 0 clicks, diff whole',
      '@ act/before: token OPERATOR, heard named "perspective", 0 clicks, diff whole',
      '# act/before: token OPERATOR, heard named "vibration", 0 clicks, diff whole',
      '. act/before: token OPERATOR, heard named "ground", 0 clicks, diff whole',
      '& act/before: token OPERATOR, heard named "subject", 0 clicks, diff whole',
      '$ act/before: token OPERATOR, heard named "substrate", 0 clicks, diff whole',
      '% act/before: token OPERATOR, heard named "measure", 0 clicks, diff whole',
      '<> join/between: token OPERATOR, heard unread "unread <>b", 0 clicks, diff whole',
      '; join/between: token CONNECTOR, heard named "sequence of 2", 0 clicks, diff whole',
      ', join/between: token COMMA, heard named "list of 2", 0 clicks, diff whole',
      '~> join/between: token CONNECTOR, heard named "movement of 2", 0 clicks, diff whole',
      '. join/between: token IDENTIFIER~part, heard named "tight of 2", 0 clicks, diff whole',
      '.. join/between: token CONNECTOR, heard as_matter "a..b", 0 clicks, diff whole',
      '-> join/between: token CONNECTOR, heard as_matter "a->b", 0 clicks, diff whole',
      '|| join/between: token CONNECTOR, heard as_matter "a||b", 0 clicks, diff whole',
      '| join/between: token CONNECTOR, heard as_matter "a|b", 0 clicks, diff whole',
      '/ join/between: token CONNECTOR, heard as_matter "a/b", 0 clicks, diff whole',
      '+ join/between: token CONNECTOR, heard as_matter "a+b", 0 clicks, diff whole',
      '- join/between: token CONNECTOR, heard unread "unread -", 0 clicks, diff whole',
      '<-> join/between: token CONNECTOR, heard unread "unread <->b", 0 clicks, diff whole',
      '=> join/between: token ARROW, heard as_matter "a=>b", 0 clicks, diff whole',
      '~ join/between: token OPERATOR, heard named "potential", 0 clicks, diff whole',
      '^ join/between: token OPERATOR, heard named "ascension", 0 clicks, diff whole',
      '& join/between: token OPERATOR, heard named "subject", 0 clicks, diff whole',
      '@ join/between: token OPERATOR, heard named "perspective", 0 clicks, diff whole',
      '[ bound/pair: token CONTAINER_OPEN, heard named "mode", 1 click, diff whole',
      '] bound/pair: token CONTAINER_CLOSE, heard silent, 1 click, diff whole',
      '{ bound/pair: token CONTAINER_OPEN, heard named "definition", 1 click, diff whole',
      '} bound/pair: token CONTAINER_CLOSE, heard silent, 1 click, diff whole',
      '( bound/pair: token CONTAINER_OPEN, heard named "scene", 1 click, diff whole',
      ') bound/pair: token CONTAINER_CLOSE, heard silent, 1 click, diff whole',
      '< bound/pair: token CAPSULE_OPEN, heard named "concept", 0 clicks, diff whole',
      '> bound/pair: token CAPSULE_CLOSE, heard silent, 0 clicks, diff whole',
      '#> particle/before: token PARTICLE~part, heard named "anchor", 0 clicks, diff whole',
      '#: particle/before: token PARTICLE~part, heard named "lens", 0 clicks, diff whole',
      '#! particle/before: token PARTICLE~part, heard named "focus", 0 clicks, diff whole',
      '~# particle/before: token ANNOTATION~part, heard misnamed "potential", 0 clicks, diff whole',
    ])
  })

  it('counts, per class, the readings each sense carries', () => {
    expect(senseCoverage()).toEqual([
      { class: 'matter', readings: 3, token: 1, named: 0, sounded: 0, diff: 3 },
      { class: 'vacuum', readings: 4, token: 4, named: 0, sounded: 4, diff: 0 },
      { class: 'act', readings: 12, token: 12, named: 12, sounded: 0, diff: 12 },
      { class: 'join', readings: 18, token: 17, named: 8, sounded: 0, diff: 18 },
      { class: 'bound', readings: 8, token: 8, named: 4, sounded: 6, diff: 8 },
      { class: 'particle', readings: 4, token: 0, named: 3, sounded: 0, diff: 4 },
    ])
  })
})
