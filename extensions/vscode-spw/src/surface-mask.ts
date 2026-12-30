import { lex } from '@spwashi/spw-seed'

/** UTF-16 offsets match RegExp indices and VS Code document positions. */
export function buildExclusionMask(text: string): Uint8Array {
  const mask = new Uint8Array(text.length)
  for (const { type, span, value } of lex(text, { eventPolicy: 'none' }).tokens) {
    // Keep the annotation start available, but never recolor its > or !
    // as an independent bracket or action.
    if (type === 'PARTICLE' && (value.startsWith('#>') || value.startsWith('#!'))) {
      mask[span.start.offset + 1] = 1
    }
    // Leave a quantity's percent sign and the whole arrow to syntax coloring.
    // A brace or sigil decoration would otherwise split the token.
    if (type === 'NUMBER' && text[span.end.offset] === '%') mask[span.end.offset] = 1
    if (type === 'ARROW' || (type === 'CONNECTOR' && value.endsWith('>'))) {
      mask.fill(1, span.start.offset, span.end.offset)
      continue
    }
    if (type !== 'TEXT' && type !== 'COMMENT' && type !== 'STRING' && type !== 'PHRASE') continue
    const start = span.start.offset
    // A possessive or contraction in prose is not an opening quote.
    if (text[start] === "'" && /\w/.test(text[start - 1] ?? '')) continue
    mask.fill(1, start, span.end.offset)
  }
  return mask
}

type Compound = [start: number, length: number]

function surfaceMasks(text: string) {
  const excl = buildExclusionMask(text)
  const compMask = new Uint8Array(text.length)
  const tildeHash: Compound[] = []
  const expSlot: Compound[] = []

  // Leave the opening bracket of =exp[ to the brace layer.
  for (const match of text.matchAll(/~#[a-zA-Z_][\w-]*:?|=exp(?=\[)/g)) {
    const start = match.index
    if (excl[start]) continue
    const length = match[0].length
    const ranges = match[0] === '=exp' ? expSlot : tildeHash
    ranges.push([start, length])
    compMask.fill(1, start, start + length)
  }
  return { excl, compMask, tildeHash, expSlot }
}

/** Split editors share a document. Reopening the same URI creates a new one. */
export function createSurfaceMaskCache() {
  type Document = { readonly version: number }
  const cache = new WeakMap<Document, { version: number; masks: ReturnType<typeof surfaceMasks> }>()
  return (doc: Document, text: string) => {
    const cached = cache.get(doc)
    if (cached?.version === doc.version) return cached.masks
    const masks = surfaceMasks(text)
    cache.set(doc, { version: doc.version, masks })
    return masks
  }
}
