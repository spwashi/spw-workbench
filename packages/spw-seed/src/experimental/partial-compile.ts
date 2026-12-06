/**
 * Partial compilation: a part of a surface read as far as its selector asks,
 * into plain data a host keeps and refers to by the part's key
 * (spw.partial-compile/1).
 *
 *   foo     found    lex        its name, kind, key, line and span; nothing inside read
 *   foo{    opened   parse      its direct parts named, their contents unread
 *   foo.}   body     semantic   what it holds, read whole into plain data, with a hash of its text
 *   foo.]   mode     semantic   what holds it so: its head, operator, label, head frame and ~# notes
 *   foo.)   scene    pragmatic  where it stands: its holders, the #> anchor above it, what is beside it
 *   foo.>   concept  pragmatic  what it refers to: the references it writes, each one this surface
 *                               can answer resolved to a part's key
 *
 * After the ground act . a close names the slot the part is read through: the
 * line reader's four pairs (line/names.ts PAIRS), { } body, [ ] mode, ( ) scene,
 * < > concept. What a part holds and how it is held are its semantics; where it
 * stands and what it points at are its pragmatics, as context and reference are
 * in linguistics. The phases are the runtime's PHASE_ORDER less optimize, so a
 * register cell read further keeps its earlier phases as facets, the ones a
 * memory policy lets go first.
 *
 * A phase costs what it discloses. A table scans the surface's brace pairs once
 * (linear, no parse): that finds and keys every container, so foo and foo.)
 * cost no parse; foo.] parses only when the part contains ~# notes, and foo.>
 * parses only when the part contains @ or ~. Opening a part parses its own text
 * and nothing else (a brace pair is a compilation unit: its text parses alone
 * as it does in place, a law the tests and a corpus census hold), and a parse
 * is kept for every container inside it, so a part opened once is never parsed
 * again and opening outer parts first parses each character once. A field is
 * found when the part holding it opens. table.parses counts the parses paid.
 *
 * A dialect belongs to the surface, not the part: the table resolves the
 * surface's dialect once (its header, pragma or path) and parses every part
 * under it, since a part's own text can sniff as another dialect (a part that
 * mentions @profile:Spw.l reads as Spw.l alone). A surface its dialect rewrites
 * before parsing (Spw.l and Spw.q join lines) is parsed nowhere: offsets in the
 * rewritten text are not the surface's, so its containers are found and keyed
 * and each reads whole as its text, unread.
 *
 * A part is a named container or a field. A container's name is the address's
 * (address.ts pairIdentifier): its label or the word before its open. A field is
 * key: value or ~#key: value in a named container or at the top; a field whose
 * value is a container is that container. A part's key is the names from the
 * outermost named container to it, joined by '.'; an unnamed container is passed
 * through. The second part with a key already taken is key[2], as the address
 * reads chapter[16] (chapter[1][2] is the second chapter[1]). A selector's path
 * matches every part whose key ends with it: door{ opens every door,
 * hosts.door{ only the one in hosts. Containers are keyed before fields, so a
 * field sharing its container sibling's name is the one keyed name[2].
 *
 * Selector syntax lives in part-selector.ts; body reading in part-reading.ts;
 * Spw card rendering in part-card.ts.
 *
 * Reading the selectors as a ladder of disclosure and four slots is a trial reading
 * (interpretation-trials, wonder_trial_part_selectors), not parser law. A part whose text
 * the parser cannot structure reads whole as { '~': source }. Browser-safe.
 */

import { textHash } from '../canonical/content-hash'
import { getNodeChildren } from '../instrumentation/audit'
import { parse } from '../parser'
import { applyDialectPreprocess } from '../dialect/detect'
import { resolveSurfaceProfile } from '../dialect/syntax-stack'
import type { ASTNode } from '../types'
import type { ProgressiveProductStatus } from '../ir/progressive'
import type { AnnotationNode, BindingNode } from '../types/ast/nodes'
import { PAIRS, type PairKey } from '../line/names'
import { anchorAtOffset, pairIdentifier, scanAnchorOffsets, writtenHead } from './address'
import { scanPairLabels, type BracePair } from './pair-labels'
import { fieldName, holdsContainer, read, readReferences, type PartValue, type ReadContext, type WrittenReference } from './part-reading'
import {
  KEY_SEGMENT,
  PARTIAL_COMPILE_SCHEMA,
  PART_PHASES,
  PART_READINGS,
  parsePartSelector,
  partSelector,
  segmentsEndWith,
  segmentsOf,
  splitPath,
  writtenName,
  type PartKind,
  type PartPhase,
  type PartReading,
  type PartSelector,
  type SelectorReading,
} from './part-selector'

export { PARTIAL_COMPILE_SCHEMA, PART_PHASES, PART_READINGS, parsePartSelector, partSelector } from './part-selector'
export type { PartKind, PartPhase, PartReading, PartSelector, SelectorReading } from './part-selector'
export type { PartValue, WrittenReference } from './part-reading'

export interface PartRef {
  key: string
  name: string
  kind: PartKind
  line: number
}

/** foo.]: what holds a part so. */
export interface PartMode {
  /** The text before its open that heads it: ^door, =bias[axis], spw_quest: . */
  head: string
  /** The acts its head starts with. */
  operator?: string
  /** Its pair label. */
  label?: string
  /** What its head frame holds: 16 in chapter[16]{, axis in =bias[axis]{. */
  frame?: string
  /** Its ~# fields, read. */
  notes: Record<string, PartValue>
}

/** foo.): where a part stands. */
export interface PartScene {
  /** The keys of the named containers holding it, outermost first. */
  holders: string[]
  /** The nearest #> anchor above it, without the #>. */
  anchor: string | null
  /** The keys of the named containers beside it, under the same holder. */
  beside: string[]
}

/** foo.>: a reference the part writes, with the part it names when this surface has one. */
export interface PartReference extends WrittenReference {
  part?: string
}

export interface CompiledPart extends PartRef {
  schema: typeof PARTIAL_COMPILE_SCHEMA
  reading: PartReading
  phase: PartPhase
  status: ProgressiveProductStatus
  /** The selector that compiles this part, and only parts keyed as it is, to this phase. */
  selector: string
  /** [start, end) offsets of the part in the source. */
  span: [number, number]
  /** Direct parts, from parse on. */
  parts?: PartRef[]
  /** The part read whole, at body. */
  value?: PartValue
  /** textHash of the part's source, at body: a kept cell whose hash differs is stale. */
  hash?: string
  mode?: PartMode
  scene?: PartScene
  refs?: PartReference[]
}

/** Narrowed compiled part shape when a selector's reading is known statically. */
export type CompiledPartFor<R extends PartReading = PartReading> =
  PartReading extends R ? CompiledPart
    : R extends 'found' ? CompiledPart & { reading: 'found'; phase: 'lex'; status: 'partial' }
    : R extends 'opened' ? CompiledPart & { reading: 'opened'; phase: 'parse'; status: 'partial'; parts: PartRef[] }
    : R extends 'body' ? CompiledPart & { reading: 'body'; phase: 'semantic'; status: 'complete'; parts: PartRef[]; value: PartValue; hash: string }
    : R extends 'mode' ? CompiledPart & { reading: 'mode'; phase: 'semantic'; status: 'complete'; mode: PartMode }
    : R extends 'scene' ? CompiledPart & { reading: 'scene'; phase: 'pragmatic'; status: 'complete'; scene: PartScene }
    : R extends 'concept' ? CompiledPart & { reading: 'concept'; phase: 'pragmatic'; status: 'complete'; refs: PartReference[] }
    : CompiledPart

interface Part extends PartRef {
  /** Pre-split key segments for O(k) suffix matching without re-parsing key strings. */
  segments: string[]
  span: [number, number]
  parent: Part | null
  /** Named containers directly inside, from the scan (sorted by span[0]). */
  containers: Part[]
  /** Fields directly inside, once the part is opened. */
  fields?: Part[]
  /** A field's node and the parse it came from. */
  field?: { node: BindingNode | AnnotationNode; ctx: ReadContext }
  /** A container's brace pair. */
  pair?: BracePair
}

/** A container's kind is the slot its pair is in the line reader, the slot a selector's close names. */
const KIND_OF_OPEN: Readonly<Record<string, PartKind>> = Object.freeze(
  Object.fromEntries((Object.keys(PAIRS) as PairKey[]).map((slot) => [PAIRS[slot].open, slot])),
)
const CONTAINER_TYPES = new Set(['Body', 'Frame', 'Scope'])

function lineStarts(source: string): number[] {
  const starts = [0]
  for (let i = 0; i < source.length; i++) if (source[i] === '\n') starts.push(i + 1)
  return starts
}

function lineAt(starts: number[], offset: number): number {
  let lo = 0
  let hi = starts.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (starts[mid]! <= offset) lo = mid
    else hi = mid - 1
  }
  return lo + 1
}

const refOf = (part: Part): PartRef => ({ key: part.key, name: part.name, kind: part.kind, line: part.line })
const bySpan = (a: Part, b: Part): number => a.span[0] - b.span[0]

/** True when a path ref's target path names the same surface file on a path-segment boundary. */
function matchesOwnPath(ownPath: string, refPath: string): boolean {
  const rel = refPath.replace(/\\/g, '/').replace(/^\.\//, '')
  return rel.length > 0 && (ownPath === rel || ownPath.endsWith(`/${rel}`))
}

/** True when `needle` appears anywhere within `source.slice(start, end)`. */
function sliceHas(source: string, start: number, end: number, needle: string): boolean {
  const idx = source.indexOf(needle, start)
  return idx !== -1 && idx + needle.length <= end
}

/** One surface, its containers scanned once, each part parsed only when a selector opens it. */
export interface PartTable {
  /** Every part, keyed, in source order: what a host can refer to. Opens the whole surface. */
  readonly parts: PartRef[]
  /** Every part the selector names, in source order, compiled as far as its phase. */
  compile<S extends string>(selector: S): CompiledPartFor<SelectorReading<S>>[]
  compile<R extends PartReading>(selector: PartSelector<R>): CompiledPartFor<R>[]
  compile(selector: string | PartSelector): CompiledPart[]
  /** The innermost part holding an offset, or null: the part a caret is in. */
  at(offset: number): PartRef | null
  /** Content hash of the first part matching a key or selector, with 0 parses for containers. */
  hashOf(selectorOrKey: string): string | null
  /** How many parses the table has paid for so far. */
  readonly parses: number
}

export interface PartTableOptions {
  /** Parse the whole surface at once, as a host that reads every part would. */
  whole?: boolean
  /** The surface's path, where its dialect is read from its place (repo-relative preferred). */
  path?: string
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
function indexMentions(source: string): Map<string, number[]> {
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

export function partTable(source: string, options: PartTableOptions = {}): PartTable {
  const profile = resolveSurfaceProfile(source, { path: options.path })
  const rewritten = profile.metasyntax.newlineAsSpace && applyDialectPreprocess(source, profile.dialect, true) !== source
  const parseOptions = { eventPolicy: 'none' as const, dialect: profile.dialect, path: options.path }
  let mentions: Map<string, number[]> | null = null
  let anchorIndex: Array<{ offset: number; anchor: string }> | null = null
  const pairAt = new Map<number, BracePair>()
  const starts = lineStarts(source)
  const taken = new Set<string>()
  const root: Part = { key: '', segments: [], name: '', kind: 'body', line: 1, span: [0, source.length], parent: null, containers: [] }
  const containers: Part[] = []
  let parses = 0

  const keyFor = (parent: Part, name: string): { key: string; segments: string[] } => {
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

  // The scan: every container, keyed, with no parse.
  // Crossing pairs are skipped as parents (a holder must close after its child), matching address.ts.
  const scan = scanPairLabels(source)
  const pairs = [...scan.pairs].sort((a, b) => a.open.at - b.open.at)
  for (const pair of pairs) pairAt.set(pair.open.at, pair)
  const open: Array<{ close: number; part: Part | null }> = []
  for (const pair of pairs) {
    while (open.length && open[open.length - 1]!.close < pair.open.at) open.pop()
    const name = pairIdentifier(source, pair)
    if (name && isHeadFrame(source, pair, pairAt, name)) {
      open.push({ close: pair.close.at, part: null })
      continue
    }
    if (name) {
      let parent: Part = root
      for (let i = open.length - 1; i >= 0; i--) {
        const entry = open[i]!
        if (entry.part && pair.close.at < entry.close) {
          parent = entry.part
          break
        }
      }
      const span: [number, number] = [pair.open.at, pair.close.at + 1]
      const { key, segments } = keyFor(parent, name)
      const part: Part = {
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

  // Parses, kept by the surface offset of every container they hold.
  const nodes = new Map<number, { node: ASTNode; ctx: ReadContext }>()
  let rootRead: { node: ASTNode; ctx: ReadContext } | null = null
  const parseText = (start: number, end: number): { node: ASTNode; ctx: ReadContext } | null => {
    if (rewritten) return null
    const text = source.slice(start, end)
    parses++
    const ast = parse(text, parseOptions).ast as ASTNode | undefined
    if (!ast) return null
    const ctx: ReadContext = {
      source: text,
      base: start,
      nameOf: (node) => {
        const pair = pairAt.get(start + node.span.start.offset)
        return pair ? pairIdentifier(source, pair) : null
      },
    }
    const stack: ASTNode[] = [ast]
    while (stack.length) {
      const node = stack.pop()!
      if (CONTAINER_TYPES.has(node.type) && !nodes.has(start + node.span.start.offset)) {
        nodes.set(start + node.span.start.offset, { node, ctx })
      }
      stack.push(...getNodeChildren(node))
    }
    return { node: ast, ctx }
  }

  const readOf = (part: Part): { node: ASTNode; ctx: ReadContext } | null => {
    if (part === root) return (rootRead ??= parseText(0, source.length))
    if (!nodes.has(part.span[0])) parseText(part.span[0], part.span[1])
    const found = nodes.get(part.span[0])
    return found && found.node.span.end.offset + found.ctx.base === part.span[1] ? found : null
  }

  /** Open a part: find the fields directly inside it, stopping at the named containers it holds. */
  const fieldsOf = (part: Part): Part[] => {
    if (part.kind === 'field') return []
    if (part.fields) return part.fields
    const found: Part[] = []
    const readResult = readOf(part)
    if (readResult) {
      const { ctx } = readResult
      const visit = (node: ASTNode, top: boolean): void => {
        if (!top && CONTAINER_TYPES.has(node.type)) {
          const pair = pairAt.get(ctx.base + node.span.start.offset)
          if (pair && pairIdentifier(source, pair)) return
        }
        if (node.type === 'Binding' || node.type === 'Annotation') {
          const field = node as BindingNode | AnnotationNode
          const name = fieldName(field)
          const value = field.type === 'Binding' ? field.value : undefined
          if (name && !(value && holdsContainer(value))) {
            const span: [number, number] = [ctx.base + node.span.start.offset, ctx.base + node.span.end.offset]
            const { key, segments } = keyFor(part, name)
            found.push({
              key,
              segments,
              name,
              kind: 'field',
              line: lineAt(starts, span[0]),
              span,
              parent: part,
              containers: [],
              field: { node: field, ctx },
            })
          }
        }
        for (const child of getNodeChildren(node)) visit(child, false)
      }
      visit(readResult.node, true)
    }
    part.fields = found
    return found
  }

  /**
   * The innermost named container holding an offset, or the root: where a field
   * written there belongs. Descends the container tree in O(depth * log(siblings))
   * for nested trees, falling back safely across crossing pairs.
   */
  const innermost = (offset: number): Part => {
    let inner: Part = root
    while (inner.containers.length > 0) {
      const kids = inner.containers
      // Binary search for the rightmost child with span[0] <= offset.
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
      let crossed: Part | null = null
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

  /** Open parts outer first, so the parse of an outer part serves every part inside it. */
  const openAll = (parts: Part[]): void => {
    for (const part of [...parts].sort(bySpan)) fieldsOf(part)
  }

  /** The node a part is read from and the parse it came from; null where the parser could not structure it. */
  const nodeOf = (part: Part): { node: ASTNode | undefined; ctx: ReadContext } | null => {
    if (part.field) {
      return {
        node: part.field.node.type === 'Binding' ? part.field.node.value : (part.field.node.value as ASTNode | undefined),
        ctx: part.field.ctx,
      }
    }
    return readOf(part)
  }

  /** A part name in this surface, resolved as a selector resolves it: the first part keyed so. */
  const resolveName = (name: string): string | undefined => {
    const segments = splitPath(name.includes('.') || KEY_SEGMENT.test(name) ? name : JSON.stringify(name))
    if (!segments) return undefined
    const container = containers.find((c) => segmentsEndWith(c.segments, segments))
    if (container) return container.key
    mentions ??= indexMentions(source)
    for (const at of mentions.get(writtenName(segments[segments.length - 1]!)) ?? []) {
      const field = fieldsOf(innermost(at)).find((f) => segmentsEndWith(f.segments, segments))
      if (field) return field.key
    }
    return undefined
  }

  const modeOf = (part: Part): PartMode => {
    if (!part.pair) {
      const mode: PartMode = { head: part.name, notes: {} }
      if (part.name.startsWith('~#')) mode.operator = '~#'
      return mode
    }
    const head = writtenHead(source, part.span[0])
    const mode: PartMode = { head, notes: {} }
    const operator = /^(?:<>|[!~@^#?=&*$%])+/.exec(head)?.[0]
    if (operator) mode.operator = operator
    if (part.pair.label) mode.label = part.pair.label
    const frame = /\[([^\]]*)\]\s*:?\s*\.?$/.exec(head)?.[1]?.trim()
    if (frame) mode.frame = frame
    // Only parse the container if its source text actually mentions a ~# note.
    if (sliceHas(source, part.span[0], part.span[1], '~#')) {
      for (const field of fieldsOf(part)) {
        if (!field.name.startsWith('~#') || !field.field) continue
        const { node, ctx } = field.field
        mode.notes[field.name] =
          node.type === 'Annotation' && node.value
            ? read(node.value as ASTNode, ctx)
            : node.type === 'Annotation'
              ? true
              : read((node as BindingNode).value, ctx)
      }
    }
    return mode
  }

  const sceneOf = (part: Part): PartScene => {
    const holders: string[] = []
    for (let holder = part.parent; holder && holder !== root; holder = holder.parent) holders.unshift(holder.key)
    const beside = (part.parent ?? root).containers.filter((c) => c !== part).map((c) => c.key)
    anchorIndex ??= scanAnchorOffsets(source)
    return { holders, anchor: anchorAtOffset(anchorIndex, part.span[0]), beside }
  }

  const refsOf = (part: Part): PartReference[] => {
    // Only parse if the part's slice can contain a Reference (@) or PathRef (~).
    if (!part.field && !sliceHas(source, part.span[0], part.span[1], '@') && !sliceHas(source, part.span[0], part.span[1], '~')) {
      return []
    }
    const found = nodeOf(part)
    if (!found?.node) return []
    const own = options.path?.replace(/\\/g, '/')
    return readReferences(found.node, found.ctx).map(({ at, target, rooted, ...written }): PartReference => {
      const ref: PartReference = { ...written, line: lineAt(starts, found.ctx.base + at) }
      const local =
        ref.kind === 'reference'
          ? !rooted
          : ref.path === '' || (!!own && !!ref.path && matchesOwnPath(own, ref.path))
      const lookup = ref.kind === 'reference' ? (target ?? ref.name) : ref.name
      const key = local && lookup ? resolveName(lookup) : undefined
      return key ? { ...ref, part: key } : ref
    })
  }

  const compiled = (part: Part, reading: PartReading): CompiledPart => {
    const { phase } = PART_READINGS[reading]
    const out: CompiledPart = {
      schema: PARTIAL_COMPILE_SCHEMA,
      ...refOf(part),
      reading,
      phase,
      status: reading === 'found' || reading === 'opened' ? 'partial' : 'complete',
      selector: partSelector(part.key, reading),
      span: part.span,
    }
    if (reading === 'found') return out
    if (reading === 'scene') {
      out.scene = sceneOf(part)
      return out
    }
    if (reading === 'mode') {
      out.mode = modeOf(part)
      return out
    }
    if (reading === 'concept') {
      out.refs = refsOf(part)
      return out
    }
    out.parts = [...part.containers, ...fieldsOf(part)].sort(bySpan).map(refOf)
    if (reading === 'opened') return out
    const found = nodeOf(part)
    out.value = part.field && !found?.node ? true : found ? read(found.node, found.ctx) : { '~': source.slice(part.span[0], part.span[1]).trim() }
    out.hash = textHash(source.slice(part.span[0], part.span[1]))
    return out
  }

  if (options.whole) openAll([root, ...containers])

  const compileImpl = (selector: string | PartSelector): CompiledPart[] => {
    const sel = typeof selector === 'string' ? parsePartSelector(selector) : selector
    if (!sel) throw new Error(`partial compile: ${JSON.stringify(selector)} is not foo, foo{, foo.}, foo.], foo.) or foo.>`)
    const parentPath = sel.path.slice(0, -1)
    const scope = sel.path.length === 1 ? [root, ...containers] : containers.filter((c) => segmentsEndWith(c.segments, parentPath))
    const inScope = new Set(scope)
    const holders = new Set<Part>()
    mentions ??= indexMentions(source)
    for (const at of mentions.get(writtenName(sel.path[sel.path.length - 1]!)) ?? []) {
      const holder = innermost(at)
      if (inScope.has(holder)) holders.add(holder)
    }
    openAll([...holders])
    const fields = [...holders].flatMap((holder) => holder.fields ?? []).filter((f) => segmentsEndWith(f.segments, sel.path))
    return [...containers.filter((c) => segmentsEndWith(c.segments, sel.path)), ...fields]
      .sort(bySpan)
      .map((part) => compiled(part, sel.reading))
  }

  const hashOf = (selectorOrKey: string): string | null => {
    const sel = parsePartSelector(selectorOrKey)
    if (!sel) return null
    const exact = containers.find((c) => c.key === sel.path.join('.'))
    if (exact) return textHash(source.slice(exact.span[0], exact.span[1]))
    const suffixContainer = containers.find((c) => segmentsEndWith(c.segments, sel.path))
    if (suffixContainer) return textHash(source.slice(suffixContainer.span[0], suffixContainer.span[1]))
    const parentPath = sel.path.slice(0, -1)
    const scope = sel.path.length === 1 ? [root, ...containers] : containers.filter((c) => segmentsEndWith(c.segments, parentPath))
    const inScope = new Set(scope)
    mentions ??= indexMentions(source)
    for (const at of mentions.get(writtenName(sel.path[sel.path.length - 1]!)) ?? []) {
      const holder = innermost(at)
      if (!inScope.has(holder)) continue
      const field = fieldsOf(holder).find((f) => segmentsEndWith(f.segments, sel.path))
      if (field) return textHash(source.slice(field.span[0], field.span[1]))
    }
    return null
  }

  return {
    get parts() {
      openAll([root, ...containers])
      return [...containers, ...containers.flatMap((c) => c.fields ?? []), ...(root.fields ?? [])].sort(bySpan).map(refOf)
    },
    compile: compileImpl as PartTable['compile'],
    at(offset) {
      const inner = innermost(offset)
      const field = fieldsOf(inner).find((f) => f.span[0] <= offset && offset < f.span[1])
      const found = field ?? (inner === root ? null : inner)
      return found ? refOf(found) : null
    },
    hashOf,
    get parses() {
      return parses
    },
  }
}

/** Compile every part the selector names in one source; partTable reads a source once for many selectors. */
export function compileParts<S extends string>(source: string, selector: S, options?: PartTableOptions): CompiledPartFor<SelectorReading<S>>[]
export function compileParts<R extends PartReading>(source: string, selector: PartSelector<R>, options?: PartTableOptions): CompiledPartFor<R>[]
export function compileParts(source: string, selector: string | PartSelector, options?: PartTableOptions): CompiledPart[]
export function compileParts(source: string, selector: string | PartSelector, options?: PartTableOptions): CompiledPart[] {
  return partTable(source, options).compile(selector)
}
