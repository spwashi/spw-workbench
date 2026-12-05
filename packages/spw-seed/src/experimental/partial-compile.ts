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
 * (linear, no parse): that finds and keys every container, so foo costs no parse.
 * Opening a part parses its own text and nothing else (a brace pair is a
 * compilation unit: its text parses alone as it does in place, a law the tests
 * and a corpus census hold), and a parse is kept for every container inside it,
 * so a part opened once is never parsed again and opening outer parts first
 * parses each character once. A field is found when the part holding it opens.
 * table.parses counts the parses paid.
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
 * The body reading and its folds live in part-reading.ts.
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
import { addressAt, pairIdentifier, writtenHead } from './address'
import { scanPairLabels, type BracePair } from './pair-labels'
import { fieldName, holdsContainer, read, readReferences, type PartValue, type ReadContext, type WrittenReference } from './part-reading'

export type { PartValue, WrittenReference } from './part-reading'

export const PARTIAL_COMPILE_SCHEMA = 'spw.partial-compile/1' as const

export const PART_PHASES = ['lex', 'parse', 'semantic', 'pragmatic'] as const
export type PartPhase = (typeof PART_PHASES)[number]

export type PartReading = 'found' | 'opened' | PairKey

/** What a selector writes after its path for each reading, and the phase it reads to; a slot's close is its pair's. */
export const PART_READINGS: Readonly<Record<PartReading, { suffix: string; phase: PartPhase }>> = Object.freeze({
  found: { suffix: '', phase: 'lex' },
  opened: { suffix: '{', phase: 'parse' },
  body: { suffix: `.${PAIRS.body.close}`, phase: 'semantic' },
  mode: { suffix: `.${PAIRS.mode.close}`, phase: 'semantic' },
  scene: { suffix: `.${PAIRS.scene.close}`, phase: 'pragmatic' },
  concept: { suffix: `.${PAIRS.concept.close}`, phase: 'pragmatic' },
})

/** Longest suffix first, so foo.} is never read as foo. then a stray close. */
const BY_SUFFIX = (Object.keys(PART_READINGS) as PartReading[]).sort((a, b) => PART_READINGS[b].suffix.length - PART_READINGS[a].suffix.length)

/** A container's slot (body { }, mode [ ], scene ( )), or a field. */
export type PartKind = PairKey | 'field'


export interface PartSelector {
  /** Key segments the part's key must end with. */
  path: string[]
  reading: PartReading
  phase: PartPhase
  /** The selector as written back: path joined by '.', then the reading's suffix. */
  text: string
}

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
  /** The part read whole, at semantic. */
  value?: PartValue
  /** textHash of the part's source, at body: a kept cell whose hash differs is stale. */
  hash?: string
  mode?: PartMode
  scene?: PartScene
  refs?: PartReference[]
}

interface Part extends PartRef {
  span: [number, number]
  parent: Part | null
  /** Named containers directly inside, from the scan. */
  containers: Part[]
  /** Fields directly inside, once the part is opened. */
  fields?: Part[]
  /** A field's node and the parse it came from. */
  field?: { node: BindingNode | AnnotationNode; ctx: ReadContext }
  /** A container's brace pair. */
  pair?: BracePair
}

const SEGMENT = /^(?:~#)?[A-Za-z_][A-Za-z0-9_-]*(?:\[\d+\])*$/
/** A container's kind is the slot its pair is in the line reader, the slot a selector's close names. */
const KIND_OF_OPEN: Readonly<Record<string, PartKind>> = Object.freeze(Object.fromEntries((Object.keys(PAIRS) as PairKey[]).map((slot) => [PAIRS[slot].open, slot])))
const CONTAINER_TYPES = new Set(['Body', 'Frame', 'Scope'])

/** A part name as key segments: a dotted name splits on its dots, a name that is not a word is quoted. */
function segmentsOf(name: string): string[] {
  const dotted = name.split('.')
  return dotted.every((s) => SEGMENT.test(s)) ? dotted : [JSON.stringify(name)]
}

const PIECE = /^"(?:[^"\\]|\\.)*"(?:\[\d+\])*|^[^."]+/

/** A key or a selector's path, read into its segments; null when a piece is not a segment. */
function splitPath(text: string): string[] | null {
  const path: string[] = []
  let at = 0
  while (at < text.length) {
    const piece = PIECE.exec(text.slice(at))?.[0]
    if (!piece) return null
    if (piece.startsWith('"')) {
      const indices = /(\[\d+\])*$/.exec(piece)![0]
      let name: unknown
      try {
        name = JSON.parse(piece.slice(0, piece.length - indices.length))
      } catch {
        return null
      }
      if (typeof name !== 'string' || !name) return null
      path.push(JSON.stringify(name) + indices)
    } else if (SEGMENT.test(piece)) path.push(piece)
    else return null
    at += piece.length
    if (at === text.length) break
    if (text[at] !== '.' || at + 1 === text.length) return null
    at += 1
  }
  return path.length ? path : null
}

/** Read foo, foo{, foo.}, foo.], foo.) or foo.>, with a dotted path; null when it is none of them. */
export function parsePartSelector(text: string): PartSelector | null {
  const written = text.trim()
  const reading = BY_SUFFIX.find((r) => written.endsWith(PART_READINGS[r].suffix))!
  const path = splitPath(written.slice(0, written.length - PART_READINGS[reading].suffix.length))
  return path ? { path, reading, phase: PART_READINGS[reading].phase, text: partSelector(path.join('.'), reading) } : null
}

/** The selector that reads the part with this key this way. */
export function partSelector(key: string, reading: PartReading): string {
  return `${key}${PART_READINGS[reading].suffix}`
}


const endsWith = (key: string, path: readonly string[]): boolean => {
  const segments = splitPath(key) ?? []
  return path.length <= segments.length && path.every((s, i) => segments[segments.length - path.length + i] === s)
}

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

/** One surface, its containers scanned once, each part parsed only when a selector opens it. */
export interface PartTable {
  /** Every part, keyed, in source order: what a host can refer to. Opens the whole surface. */
  readonly parts: PartRef[]
  /** Every part the selector names, in source order, compiled as far as its phase. */
  compile(selector: string | PartSelector): CompiledPart[]
  /** The innermost part holding an offset, or null: the part a caret is in. */
  at(offset: number): PartRef | null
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

/** The name a key segment was written as: quotes and occurrence indices off. */
function writtenName(segment: string): string {
  const bare = segment.replace(/(\[\d+\])+$/, '')
  return bare.startsWith('"') ? (JSON.parse(bare) as string) : bare
}

export function partTable(source: string, options: PartTableOptions = {}): PartTable {
  const profile = resolveSurfaceProfile(source, { path: options.path })
  const rewritten = profile.metasyntax.newlineAsSpace && applyDialectPreprocess(source, profile.dialect, true) !== source
  const parseOptions = { eventPolicy: 'none' as const, dialect: profile.dialect, path: options.path }
  let mentions: Map<string, number[]> | null = null
  const pairAt = new Map<number, BracePair>()
  const starts = lineStarts(source)
  const taken = new Set<string>()
  const root: Part = { key: '', name: '', kind: 'body', line: 1, span: [0, source.length], parent: null, containers: [] }
  const containers: Part[] = []
  let parses = 0

  const keyFor = (parent: Part, name: string): string => {
    const base = [...(parent === root ? [] : [parent.key]), ...segmentsOf(name)].join('.')
    let key = base
    for (let n = 2; taken.has(key); n++) key = `${base}[${n}]`
    taken.add(key)
    return key
  }

  // The scan: every container, keyed, with no parse.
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
      const parent = [...open].reverse().find((entry) => entry.part)?.part ?? root
      const span: [number, number] = [pair.open.at, pair.close.at + 1]
      const part: Part = { key: keyFor(parent, name), name, kind: KIND_OF_OPEN[pair.kind] ?? 'body', line: lineAt(starts, span[0]), span, parent, containers: [], pair }
      parent.containers.push(part)
      containers.push(part)
      open.push({ close: pair.close.at, part })
    } else open.push({ close: pair.close.at, part: null })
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
      if (CONTAINER_TYPES.has(node.type) && !nodes.has(start + node.span.start.offset)) nodes.set(start + node.span.start.offset, { node, ctx })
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
    const read = readOf(part)
    if (read) {
      const { ctx } = read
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
            found.push({ key: keyFor(part, name), name, kind: 'field', line: lineAt(starts, span[0]), span, parent: part, containers: [], field: { node: field, ctx } })
          }
        }
        for (const child of getNodeChildren(node)) visit(child, false)
      }
      visit(read.node, true)
    }
    part.fields = found
    return found
  }

  /** The innermost named container holding an offset, or the root: where a field written there belongs. */
  const innermost = (offset: number): Part => {
    let inner: Part = root
    for (const part of containers) if (part.span[0] <= offset && offset < part.span[1] && part.span[0] >= inner.span[0]) inner = part
    return inner
  }

  /** Open parts outer first, so the parse of an outer part serves every part inside it. */
  const openAll = (parts: Part[]): void => {
    for (const part of [...parts].sort(bySpan)) fieldsOf(part)
  }

  /** The node a part is read from and the parse it came from; null where the parser could not structure it. */
  const nodeOf = (part: Part): { node: ASTNode | undefined; ctx: ReadContext } | null => {
    if (part.field) return { node: part.field.node.type === 'Binding' ? part.field.node.value : (part.field.node.value as ASTNode | undefined), ctx: part.field.ctx }
    return readOf(part)
  }

  /** A part name in this surface, resolved as a selector of one segment resolves it: the first part keyed so. */
  const resolveName = (name: string): string | undefined => {
    const segments = splitPath(name.includes('.') || SEGMENT.test(name) ? name : JSON.stringify(name))
    if (!segments) return undefined
    const container = containers.find((c) => endsWith(c.key, segments))
    if (container) return container.key
    mentions ??= indexMentions(source)
    for (const at of mentions.get(writtenName(segments[segments.length - 1]!)) ?? []) {
      const field = fieldsOf(innermost(at)).find((f) => endsWith(f.key, segments))
      if (field) return field.key
    }
    return undefined
  }

  const modeOf = (part: Part): PartMode => {
    if (!part.pair) return { head: part.name, notes: {} }
    const head = writtenHead(source, part.span[0])
    const mode: PartMode = { head, notes: {} }
    const operator = /^(?:<>|[!~@^#?=&*$%])+/.exec(head)?.[0]
    if (operator) mode.operator = operator
    if (part.pair.label) mode.label = part.pair.label
    const frame = /\[([^\]]*)\]\s*:?\s*\.?$/.exec(head)?.[1]?.trim()
    if (frame) mode.frame = frame
    for (const field of fieldsOf(part)) {
      if (!field.name.startsWith('~#') || !field.field) continue
      const { node, ctx } = field.field
      mode.notes[field.name] = node.type === 'Annotation' && node.value ? read(node.value as ASTNode, ctx) : node.type === 'Annotation' ? true : read((node as BindingNode).value, ctx)
    }
    return mode
  }

  const sceneOf = (part: Part): PartScene => {
    const holders: string[] = []
    for (let holder = part.parent; holder && holder !== root; holder = holder.parent) holders.unshift(holder.key)
    const beside = (part.parent ?? root).containers.filter((c) => c !== part).map((c) => c.key)
    return { holders, anchor: addressAt(source, part.span[0], scan).anchor, beside }
  }

  const refsOf = (part: Part): PartReference[] => {
    const found = nodeOf(part)
    if (!found?.node) return []
    const own = options.path?.replace(/\\/g, '/')
    return readReferences(found.node, found.ctx).map(({ at, ...written }): PartReference => {
      const ref: PartReference = { ...written, line: lineAt(starts, found.ctx.base + at) }
      const local = ref.kind === 'reference' || ref.path === '' || (!!own && !!ref.path && own.endsWith(ref.path.replace(/^\.\//, '')))
      const key = local && ref.name ? resolveName(ref.name) : undefined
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

  return {
    get parts() {
      openAll([root, ...containers])
      return [...containers, ...containers.flatMap((c) => c.fields ?? []), ...(root.fields ?? [])].sort(bySpan).map(refOf)
    },
    compile(selector) {
      const sel = typeof selector === 'string' ? parsePartSelector(selector) : selector
      if (!sel) throw new Error(`partial compile: ${JSON.stringify(selector)} is not foo, foo{, foo.}, foo.], foo.) or foo.>`)
      const scope = sel.path.length === 1 ? [root, ...containers] : containers.filter((c) => endsWith(c.key, sel.path.slice(0, -1)))
      const inScope = new Set(scope)
      const holders = new Set<Part>()
      mentions ??= indexMentions(source)
      for (const at of mentions.get(writtenName(sel.path[sel.path.length - 1]!)) ?? []) {
        const holder = innermost(at)
        if (inScope.has(holder)) holders.add(holder)
      }
      openAll([...holders])
      const fields = [...holders].flatMap((holder) => holder.fields ?? []).filter((f) => endsWith(f.key, sel.path))
      return [...containers.filter((c) => endsWith(c.key, sel.path)), ...fields].sort(bySpan).map((part) => compiled(part, sel.reading))
    },
    at(offset) {
      const inner = innermost(offset)
      const field = fieldsOf(inner).find((f) => f.span[0] <= offset && offset < f.span[1])
      const found = field ?? (inner === root ? null : inner)
      return found ? refOf(found) : null
    },
    get parses() {
      return parses
    },
  }
}

/** Compile every part the selector names in one source; partTable reads a source once for many selectors. */
export function compileParts(source: string, selector: string | PartSelector): CompiledPart[] {
  return partTable(source).compile(selector)
}
