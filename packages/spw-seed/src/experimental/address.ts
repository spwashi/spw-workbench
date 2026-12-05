/**
 * The address of an offset: the nearest #> anchor above it and the names of the
 * pairs holding it, outermost first (docs/theory/spw/wayfinding.spw).
 *
 *   pairIdentifier   A pair's written name: its explicit label, or the word or
 *                    quoted key right before its open (chapter[16] for a
 *                    numeric frame). Null when nothing names it.
 *   resolvePairName  The name a pair is said by: its label, the head before it,
 *                    or its kind and place ("body 2 of 3").
 *   addressAt        One function from an offset to its anchor and holders.
 *
 * Structure only. A breadcrumb, a screen reader's announcement, an editor's
 * pinned path, a comparison of named containers (container-relations.ts) and the
 * sound voices (sound/wayfind.ts) all read these same names. A scan's nesting is
 * read once and kept with the scan, so naming every pair of a long file stays
 * linear in its pairs. Browser-safe.
 */

import { scanPairLabels, type BraceKind, type BracePair, type PairLabelScan } from './pair-labels'

export const ADDRESS_SCHEMA = 'spw.address/1' as const

const KIND_WORD: Readonly<Record<BraceKind, string>> = Object.freeze({
  '{': 'body',
  '[': 'frame',
  '(': 'scene',
})

export interface AddressSegment {
  name: string
  kind: BraceKind
  depth: number
  /** 1-based position among siblings of the same parent. */
  index: number
  /** Total sibling pairs under the same parent. */
  of: number
  openAt: number
  closeAt: number
  labeled: boolean
}

export interface SurfaceAddress {
  schema: typeof ADDRESS_SCHEMA
  offset: number
  line: number
  /** Nearest #> anchor at or above offset, without the #> prefix; null if none. */
  anchor: string | null
  /** Enclosing pairs at offset, outermost first. */
  containers: AddressSegment[]
  /** Anchor (prefixed with #>) followed by each container name. */
  path: string[]
  /** Human-readable address joined by ' › '. */
  text: string
}

interface PairPlace {
  /** The latest-opening pair that strictly contains this one; null at top level. */
  parent: BracePair | null
  /** 1-based position among the pairs with the same parent. */
  index: number
  /** How many pairs share that parent. */
  of: number
}

const PLACES = new WeakMap<PairLabelScan, Map<BracePair, PairPlace>>()

/**
 * Every pair's parent and place among its siblings, read once per scan. Pairs
 * come sorted by their open, so the candidates for a parent are the pairs opened
 * before it; one that closed before this pair opens holds nothing after it.
 * Crossing pairs stay correct: a candidate that does not reach past this pair's
 * close is skipped, never taken as its parent.
 */
function pairPlaces(scan: PairLabelScan): Map<BracePair, PairPlace> {
  const known = PLACES.get(scan)
  if (known) return known
  const places = new Map<BracePair, PairPlace>()
  const siblings = new Map<BracePair | null, BracePair[]>()
  const opened: BracePair[] = []
  for (const pair of scan.pairs) {
    while (opened.length && opened[opened.length - 1].close.at < pair.open.at) opened.pop()
    let parent: BracePair | null = null
    for (let i = opened.length - 1; i >= 0; i--) {
      if (pair.close.at < opened[i].close.at) {
        parent = opened[i]
        break
      }
    }
    opened.push(pair)
    const group = siblings.get(parent) ?? []
    group.push(pair)
    siblings.set(parent, group)
    places.set(pair, { parent, index: group.length, of: 0 })
  }
  for (const group of siblings.values()) for (const pair of group) places.get(pair)!.of = group.length
  PLACES.set(scan, places)
  return places
}

/** The head written before `openAt` on its line: its acts, name, frames, and a closing : or ground act (^door, =bias[axis], spw_quest: .). */
export function writtenHead(source: string, openAt: number): string {
  const lineStart = source.lastIndexOf('\n', Math.max(0, openAt - 1)) + 1
  return (HEAD.exec(source.slice(lineStart, openAt))?.[0] ?? '').trim()
}

const HEAD = /(?:<>|[!~@^#.?=&*$%])*(?:"[^"]*"|'[^']*'|[A-Za-z_][A-Za-z0-9_.-]*)?(?:\[[^\]]*\])*\s*:?\s*\.?\s*$/

/** Extract a human name written immediately before `openAt` on the same line, if any. */
function precedingName(source: string, openAt: number, exact = false): string | null {
  const lineStart = source.lastIndexOf('\n', Math.max(0, openAt - 1)) + 1
  let before = source.slice(lineStart, openAt).trimEnd()
  // A facet's ground act belongs to the open, not the name: facet.{ and key: .{ -> facet, key.
  if (before.endsWith('.') && !before.endsWith('..')) before = before.slice(0, -1).trimEnd()
  if (!before) return null
  // ^["heard"]{ or ^['heard']{ -> heard
  const bracketQuoted = before.match(/\[\s*["']([^"']+)["']\s*\]$/)
  if (bracketQuoted) return bracketQuoted[1]
  // ^"heard"{ or "heard": { -> heard
  const quoted = before.match(/["']([^"']+)["']\s*:?$/)
  if (quoted) return quoted[1]
  // ^kept[thursday]{ -> kept (skip trailing [...] or (...) modifier to find head word)
  const stripped = before.replace(/(\[[^\]]*\]|\([^)]*\))+$/, '').trimEnd()
  const ident = stripped.match(/([A-Za-z_][A-Za-z0-9_.-]*)\s*:?$/)
  if (ident) {
    if (!exact) return ident[1].replace(/_/g, ' ').trim()
    const index = before.slice(stripped.length).match(/^\s*\[\s*(\d+)\s*\]\s*$/)
    return index ? `${ident[1]}[${index[1]}]` : ident[1]
  }
  return null
}

/** Explicit pair label or the nearest written head. Positional speech labels are not identifiers. */
export function pairIdentifier(source: string, pair: BracePair): string | null {
  if (pair.label) return pair.label
  const head = precedingName(source, pair.open.at, true)
  const index = pair.kind === '[' ? source.slice(pair.open.at + 1, pair.close.at).trim() : ''
  return head && /^\d+$/.test(index) ? `${head}[${index}]` : head
}

/** Resolve a spoken name for a pair of `scan`: explicit label, preceding identifier/key, or kind + sibling index. */
export function resolvePairName(source: string, scan: PairLabelScan, pair: BracePair): { name: string; index: number; of: number } {
  const place = pairPlaces(scan).get(pair)
  const index = place?.index ?? 1
  const of = place?.of ?? 1
  if (pair.label) return { name: pair.label.replace(/_/g, ' ').trim(), index, of }
  const head = precedingName(source, pair.open.at)
  if (head) return { name: head, index, of }
  return { name: `${KIND_WORD[pair.kind]} ${index} of ${of}`, index, of }
}

const ANCHOR_LINE = /^#>([A-Za-z0-9_.-]+)/

/** Every `#>` anchor line in `source`, sorted by its line-start offset. */
export function scanAnchorOffsets(source: string): Array<{ offset: number; anchor: string }> {
  const anchors: Array<{ offset: number; anchor: string }> = []
  let pos = 0
  while (pos <= source.length) {
    const nl = source.indexOf('\n', pos)
    const end = nl === -1 ? source.length : nl
    const match = source.slice(pos, end).trim().match(ANCHOR_LINE)
    if (match) anchors.push({ offset: pos, anchor: match[1] })
    if (nl === -1) break
    pos = nl + 1
  }
  return anchors
}

/** Nearest `#>` anchor at or before `offset` from a sorted `scanAnchorOffsets` table, or null. */
export function anchorAtOffset(anchors: ReadonlyArray<{ offset: number; anchor: string }>, offset: number): string | null {
  if (anchors.length === 0 || offset < anchors[0]!.offset) return null
  let lo = 0
  let hi = anchors.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (anchors[mid]!.offset <= offset) lo = mid
    else hi = mid - 1
  }
  return anchors[lo]!.anchor
}

/** Nearest #> anchor at or above `offset`, plus 1-based line number of `offset`. */
function anchorAbove(source: string, offset: number): { anchor: string | null; line: number } {
  const clamped = Math.max(0, Math.min(source.length, offset))
  let anchor: string | null = null
  let line = 1
  let pos = 0
  while (pos <= clamped) {
    const nl = source.indexOf('\n', pos)
    const end = nl === -1 ? source.length : nl
    const text = source.slice(pos, end).trim()
    const match = text.match(ANCHOR_LINE)
    if (match) anchor = match[1]
    if (nl === -1 || nl >= clamped) break
    line++
    pos = nl + 1
  }
  return { anchor, line }
}

/** One function from an offset to the nearest anchor and the names of the pairs holding it. */
export function addressAt(source: string, offset: number, scan: PairLabelScan = scanPairLabels(source)): SurfaceAddress {
  const clamped = Math.max(0, Math.min(source.length, offset))
  const { anchor, line } = anchorAbove(source, clamped)
  const holding = scan.pairs
    .filter((pair) => pair.open.at < clamped && clamped <= pair.close.at)
    .sort((a, b) => a.open.at - b.open.at)

  const containers: AddressSegment[] = holding.map((pair) => {
    const { name, index, of } = resolvePairName(source, scan, pair)
    return {
      name,
      kind: pair.kind,
      depth: pair.depth,
      index,
      of,
      openAt: pair.open.at,
      closeAt: pair.close.at,
      labeled: pair.label !== undefined,
    }
  })

  const path: string[] = []
  if (anchor) path.push(`#>${anchor}`)
  for (const c of containers) path.push(c.name)

  return {
    schema: ADDRESS_SCHEMA,
    offset: clamped,
    line,
    anchor,
    containers,
    path,
    text: path.join(' › '),
  }
}
