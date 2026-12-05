/**
 * Spw card rendering for compiled parts (spw.partial-compile/1).
 *
 * Keeps a CompiledPart's Spw representation in seed (browser-safe) so any host,
 * browser reader, language server, or CLI produces the exact same card.
 */

import { facet, formatSpwCard, type SpwCardPart } from '../canonical/spw-card'
import type { CompiledPart } from './partial-compile'
import { writePartValue } from './part-reading'

/** Safe phrase or string facet: uses a backtick phrase unless the text itself holds a backtick. */
function codeFacet(key: string, text: string): SpwCardPart {
  if (!text) return facet.raw(key, '_')
  if (text.includes('`')) return facet.str(key, text)
  return facet.raw(key, `\`${text}\``)
}

/** A part key that is valid immediately after `@` in Spw syntax. */
const BARE_REF_KEY = /^[A-Za-z_][A-Za-z0-9_.-]*(?:\[\d+\])*$/

/** Render a compiled part as a Spw card titled by its selector, ready to keep, diff, or read again. */
export function formatPartCard(part: CompiledPart): string {
  const parts: SpwCardPart[] = [
    facet.atom('key', part.key),
    facet.atom('kind', part.kind),
    facet.atom('line', part.line),
  ]
  if (part.parts) parts.push(facet.list('parts', part.parts.map((p) => p.key)))
  if (part.reading === 'body' && part.value !== undefined) {
    parts.push(facet.raw('value', writePartValue(part.value)), facet.str('hash', part.hash))
  }
  if (part.mode) {
    const { head, operator, label, frame, notes } = part.mode
    parts.push(codeFacet('head', head))
    if (operator) parts.push(codeFacet('operator', operator))
    if (label) parts.push(facet.str('label', label))
    if (frame) parts.push(codeFacet('frame', frame))
    const written = Object.entries(notes)
    if (written.length) {
      parts.push(facet.group('notes', written.map(([name, value]) => facet.raw(name.slice(2), writePartValue(value)))))
    }
  }
  if (part.scene) {
    parts.push(
      facet.list('holders', part.scene.holders),
      facet.atom('anchor', part.scene.anchor ? `#>${part.scene.anchor}` : '_'),
      facet.list('beside', part.scene.beside),
    )
  }
  if (part.refs) {
    // A reference is Spw already; one this surface answers is followed by @key (or quoted key when non-identifier).
    const items = part.refs.map((ref) => {
      if (!ref.part) return ref.text
      const target = BARE_REF_KEY.test(ref.part) ? `@${ref.part}` : JSON.stringify(ref.part)
      return `${ref.text} ${target}`
    })
    parts.push(facet.raw('refs', items.length ? `#[ ${items.join(' ; ')} ]` : '#[]'))
  }
  return formatSpwCard(part.selector, parts)
}
