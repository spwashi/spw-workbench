/**
 * Zero-parse static indexing for partial compilation (spw.partial-compile/1).
 *
 * Scans brace pairs into a keyed container tree, indexes line starts and field
 * mentions, and locates the innermost container covering any offset without
 * invoking the parser. Browser-safe.
 */

import type { AnnotationNode, BindingNode } from '../types/ast/nodes'
import { PAIRS, type PairKey } from '../line/names'
import { pairIdentifier } from './address'
import { scanPairLabels, type BracePair } from './pair-labels'
import type { ReadContext } from './part-reading'
import { segmentsOf, type PartKind } from './part-selector'

export interface PartRef {
  key: string
  name: string
  kind: PartKind
  line: number
}

export interface IndexedPart extends PartRef {
  /** Pre-split key segments for O(k) suffix matching without re-parsing key strings. */
  segments: string[]
  span: [number, number]
  parent: IndexedPart | null
  /** Named containers directly inside, from the scan (sorted by span[0]). */
  containers: IndexedPart[]
  /** Fields directly inside, once the part is opened. */
  fields?: IndexedPart[]
  /** A field's node and the parse it came from. */
  field?: { node: BindingNode | AnnotationNode; ctx: ReadContext }
  /** A container's brace pair. */
  pair?: BracePair
}

export type PartKeyer = (parent: IndexedPart, name: string) => { key: string; segments: string[] }

export interface ContainerTree {
  root: IndexedPart
  containers: IndexedPart[]
  pairAt: Map<number, BracePair>
  starts: number[]
  keyFor: PartKeyer
}

/** A container's kind is the slot its pair is in the line reader, the slot a selector's close names. */
const KIND_OF_OPEN: Readonly<Record<string, PartKind>> = Object.freeze(
  Object.fromEntries((Object.keys(PAIRS) as PairKey[]).map((slot) => [PAIRS[slot].open, slot])),
)

export const refOf = (part: IndexedPart): PartRef => ({
  key: part.key,
  name: part.name,
  kind: part.kind,
  line: part.line,
})

export const bySpan = (a: IndexedPart, b: IndexedPart): number => a.span[0] - b.span[0]

export function lineStarts(source: string): number[] {
  const starts = [0]
  for (let i = 0; i < source.length; i++) if (source[i] === '\n') starts.push(i + 1)
  return starts
}

export function lineAt(starts: readonly number[], offset: number): number {
  let lo = 0
  let hi = starts.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (starts[mid]! <= offset) lo = mid
    else hi = mid - 1
  }
  return lo + 1
}

/** True when a path ref's target path names the same surface file on a path-segment boundary. */
export function matchesOwnPath(ownPath: string, refPath: string): boolean {
  const rel = refPath.replace(/\\/g, '/').replace(/^\.\//, '')
  return rel.length > 0 && (ownPath === rel || ownPath.endsWith(`/${rel}`))
}

/** True when `needle` appears anywhere within `source.slice(start, end)`. */
export function sliceHas(source: string, start: number, end: number, needle: string): boolean {
  const idx = source.indexOf(needle, start)
  return idx !== -1 && idx + needle.length <= end
}

/** chapter[16]{ and =bias[axis]{: a frame its body follows at once, under the same name, is the head's, not a part. */
function isHeadFrame(source: string, pair: BracePair, pairAt: Map<number, BracePair>, name: string): boolean {
  if (pair.kind !== '[') return false
  const next = pairAt.get(pair.close.at + 1)
  return !!next && next.kind !== '[' && pairIdentifier(source, next) === name
}

const MENTION = /~#([A-Za-z_][A-Za-z0-9_-]*)|(?<![A-Za-z0-9_-])([A-Za-z_][A-Za-z0-9_-]*)\s*:|"((?:[^"\\]|\\.)*)"\s*:|'([^'\\]*)'\s*:/g

/**
 * Every place a field could be written, by its name: name:, "name":, 'name': or
 * ~#name. One pass over the text, read once per table; a superset of the true
 * places is only slower, and the corpus census holds that it misses none.
 */
export function indexMentions(source: string): Map<string, number[]> {
  const index = new Map<string, number[]>()
  for (const match of source.matchAll(MENTION)) {
    let name = match[1] !== undefined ? `~#${match[1]}` : match[2] ?? match[4]
    if (name === undefined) {
      try {
        name = JSON.parse(`"${match[3]}"`) as string
      } catch {
        name = match[3]!
      }
    }
    const at = index.get(name)
    if (at) at.push(match.index!)
    else index.set(name, [match.index!])
  }
  return index
}

/**
 * Scan every named container in `source` into a tree with unique keys and no parse.
 * Crossing pairs are skipped as parents (a holder must close after its child), matching address.ts.
 */
export function scanContainerTree(source: string): ContainerTree {
  const pairAt = new Map<number, BracePair>()
  const starts = lineStarts(source)
  const taken = new Set<string>()
  const root: IndexedPart = {
    key: '',
    segments: [],
    name: '',
    kind: 'body',
    line: 1,
    span: [0, source.length],
    parent: null,
    containers: [],
  }
  const containers: IndexedPart[] = []

  const keyFor: PartKeyer = (parent, name) => {
    const added = segmentsOf(name)
    const baseSegments = parent === root ? added : [...parent.segments, ...added]
    const base = baseSegments.join('.')
    let key = base
    let suffix = ''
    for (let n = 2; taken.has(key); n++) {
      suffix = `[${n}]`
      key = `${base}${suffix}`
    }
    taken.add(key)
    if (!suffix) return { key, segments: baseSegments }
    const segments = [...baseSegments]
    segments[segments.length - 1] = `${segments[segments.length - 1]}${suffix}`
    return { key, segments }
  }

  const scan = scanPairLabels(source)
  const pairs = [...scan.pairs].sort((a, b) => a.open.at - b.open.at)
  for (const pair of pairs) pairAt.set(pair.open.at, pair)

  const open: Array<{ close: number; part: IndexedPart | null }> = []
  for (const pair of pairs) {
    while (open.length && open[open.length - 1]!.close < pair.open.at) open.pop()
    const name = pairIdentifier(source, pair)
    if (name && isHeadFrame(source, pair, pairAt, name)) {
      open.push({ close: pair.close.at, part: null })
      continue
    }
    if (name) {
      let parent: IndexedPart = root
      for (let i = open.length - 1; i >= 0; i--) {
        const entry = open[i]!
        if (entry.part && pair.close.at < entry.close) {
          parent = entry.part
          break
        }
      }
      const span: [number, number] = [pair.open.at, pair.close.at + 1]
      const { key, segments } = keyFor(parent, name)
      const part: IndexedPart = {
        key,
        segments,
        name,
        kind: KIND_OF_OPEN[pair.kind] ?? 'body',
        line: lineAt(starts, span[0]),
        span,
        parent,
        containers: [],
        pair,
      }
      parent.containers.push(part)
      containers.push(part)
      open.push({ close: pair.close.at, part })
    } else {
      open.push({ close: pair.close.at, part: null })
    }
  }

  return { root, containers, pairAt, starts, keyFor }
}

/**
 * The innermost named container holding an offset, or `root`: where a field
 * written there belongs. Descends the container tree in O(depth * log(siblings))
 * for nested trees, falling back safely across crossing pairs.
 */
export function innermostContainer(root: IndexedPart, offset: number): IndexedPart {
  let inner: IndexedPart = root
  while (inner.containers.length > 0) {
    const kids = inner.containers
    let lo = 0
    let hi = kids.length - 1
    let hit = -1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (kids[mid]!.span[0] <= offset) {
        hit = mid
        lo = mid + 1
      } else {
        hi = mid - 1
      }
    }
    if (hit === -1) break
    const candidate = kids[hit]!
    if (offset < candidate.span[1]) {
      inner = candidate
      continue
    }
    // Crossing pairs can leave an earlier sibling whose span still covers offset.
    let crossed: IndexedPart | null = null
    for (let i = hit - 1; i >= 0; i--) {
      if (offset < kids[i]!.span[1]) {
        crossed = kids[i]!
        break
      }
    }
    if (!crossed) break
    inner = crossed
  }
  return inner
}
