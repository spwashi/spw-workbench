/**
 * Partial compilation: a part of a surface read as far as its selector asks,
 * into plain data a host keeps and refers to by the part's key
 * (spw.partial-compile/1).
 *
 *   foo     lex       the part found: its name, kind, key, line and span; nothing inside read
 *   foo{    parse     the part opened: its direct parts named, their contents unread
 *   foo.}   semantic  the part closed: read whole into plain data, with a hash of its text
 *
 * The phases are the first three of the runtime's PHASE_ORDER, so a register
 * cell compiled further keeps its earlier phases as facets, the ones a memory
 * policy lets go first (spw-runtime state/part-memory.ts writes them).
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
 * The semantic reading, with each fold it makes and why:
 *   key: value, ~#key: value   a record's fields; a key written again is key[2]
 *   name{ … }                  a field under the container's name, as the address names it
 *   [ a, b ]                   a list
 *   .{ … }                     the record or list its body reads as
 *   "text" `phrase` 3 true     the text, the phrase, the number, the boolean
 *   a bare name                its text
 *   any other form             { '~': source }: unread, kept as potential, so a host can parse it
 *                              again; a container headed by an operation (^door{ }) is one, and
 *                              its own selector (door.}) reads its body
 *   items beside fields        the fields, with the items listed under '_'
 *
 * Reading the three selectors as a ladder of disclosure is a trial reading
 * (interpretation-trials, wonder_trial_part_selectors), not parser law. A part whose text
 * the parser cannot structure reads whole as { '~': source }. Browser-safe.
 */

import { textHash } from '../canonical/content-hash'
import { getNodeChildren } from '../instrumentation/audit'
import { parse } from '../parser'
import { decodeQuotedToken } from '../query/quoted'
import { applyDialectPreprocess } from '../dialect/detect'
import { resolveSurfaceProfile } from '../dialect/syntax-stack'
import type { ASTNode } from '../types'
import type { ProgressiveProductStatus } from '../ir/progressive'
import type { AnnotationNode, BindingNode, BodyNode, ExpressionNode, FrameNode, LiteralNode, OperationNode, ParameterNode, SequenceNode } from '../types/ast/nodes'
import { pairIdentifier } from './address'
import { scanPairLabels, type BracePair } from './pair-labels'

export const PARTIAL_COMPILE_SCHEMA = 'spw.partial-compile/1' as const

export const PART_PHASES = ['lex', 'parse', 'semantic'] as const
export type PartPhase = (typeof PART_PHASES)[number]

/** What a selector writes after its path to ask for each phase. */
export const PART_SUFFIX: Readonly<Record<PartPhase, string>> = Object.freeze({ lex: '', parse: '{', semantic: '.}' })

export type PartKind = 'body' | 'frame' | 'scene' | 'field'

export type PartValue = string | number | boolean | null | PartValue[] | { [key: string]: PartValue }

export interface PartSelector {
  /** Key segments the part's key must end with. */
  path: string[]
  phase: PartPhase
  /** The selector as written back: path joined by '.', then the phase's suffix. */
  text: string
}

export interface PartRef {
  key: string
  name: string
  kind: PartKind
  line: number
}

export interface CompiledPart extends PartRef {
  schema: typeof PARTIAL_COMPILE_SCHEMA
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
  /** textHash of the part's source, at semantic: a kept cell whose hash differs is stale. */
  hash?: string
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
}

const SEGMENT = /^(?:~#)?[A-Za-z_][A-Za-z0-9_-]*(?:\[\d+\])*$/
const KIND_WORD: Readonly<Record<string, PartKind>> = Object.freeze({ '{': 'body', '[': 'frame', '(': 'scene' })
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

/** Read `foo`, `foo{` or `foo.}`, with a dotted path; null when it is none of them. */
export function parsePartSelector(text: string): PartSelector | null {
  const written = text.trim()
  const phase: PartPhase = written.endsWith('.}') ? 'semantic' : written.endsWith('{') ? 'parse' : 'lex'
  const path = splitPath(written.slice(0, written.length - PART_SUFFIX[phase].length))
  return path ? { path, phase, text: partSelector(path.join('.'), phase) } : null
}

/** The selector that compiles the part with this key to this phase. */
export function partSelector(key: string, phase: PartPhase): string {
  return `${key}${PART_SUFFIX[phase]}`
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

/** The single term of an expression that holds nothing else, or null. */
function soleTerm(expr: ExpressionNode): ASTNode | null {
  const e = expr as ExpressionNode & { frame?: unknown; scope?: unknown; capsule?: unknown; body?: unknown }
  if (e.terms.length !== 1 || e.connectors.length > 0 || e.frame || e.scope || e.capsule || e.body || e.modifiers) return null
  return e.terms[0] as ASTNode
}

function isFacet(node: ASTNode): node is OperationNode & { body: BodyNode } {
  const op = node as OperationNode
  return node.type === 'Operation' && op.operator.value === '.' && !!op.body && !op.frame && !op.operatorLabel && !op.modifiers
}

/** A field's value when it is a container: the container is the part, not the field. */
function holdsContainer(value: ExpressionNode): boolean {
  const term = soleTerm(value)
  return !!term && (isFacet(term) || term.type === 'Body' || term.type === 'Frame')
}

function fieldName(node: BindingNode | AnnotationNode): string | null {
  if (node.type === 'Annotation') return `~#${node.name.value}`
  const key = node.key as ASTNode & { token?: { type: string; value: string } }
  if (key.type === 'Identifier' && key.token) return key.token.value
  if (key.type === 'Literal' && key.token?.type === 'STRING') return decodeQuotedToken(key.token.value)
  return null
}

/** One parse: the text it read, where that text starts in the surface, and the address's names for its containers. */
interface ReadContext {
  source: string
  base: number
  nameOf(node: ASTNode): string | null
}

function read(node: ASTNode | undefined, ctx: ReadContext): PartValue {
  if (!node) return null
  const form = (): PartValue => ({ '~': ctx.source.slice(node.span.start.offset, node.span.end.offset).trim() })
  switch (node.type) {
    case 'Body':
      return readSequence((node as BodyNode).sequence, ctx)
    case 'Sequence':
      return readSequence(node as SequenceNode, ctx)
    case 'Frame':
      return (node as FrameNode).content.map((item) => read(item as ASTNode, ctx))
    case 'Parameter': {
      const param = node as ParameterNode
      const value = read(param.value as ASTNode, ctx)
      return param.name ? { [param.name.type === 'STRING' ? decodeQuotedToken(param.name.value) : param.name.value]: value } : value
    }
    case 'Expression': {
      const term = soleTerm(node as ExpressionNode)
      return term ? read(term, ctx) : form()
    }
    case 'Literal': {
      const token = (node as LiteralNode).token
      if (token.type === 'NUMBER') return Number(token.value)
      if (token.type === 'BOOLEAN') return token.value === 'true'
      if (token.type === 'PHRASE') return token.value.replace(/^`+|`+$/g, '')
      return decodeQuotedToken(token.value)
    }
    case 'Identifier':
      return (node as ASTNode & { token: { value: string } }).token.value
    case 'Operation':
      return isFacet(node) ? read(node.body, ctx) : form()
    default:
      return form()
  }
}

/** name{ … }: an expression of bare names holding a body the address names. */
function namedBody(expr: ExpressionNode, ctx: ReadContext): { name: string; body: BodyNode } | null {
  const e = expr as ExpressionNode & { body?: BodyNode; scope?: unknown; capsule?: unknown }
  if (!e.body || e.connectors.length > 0 || e.scope || e.capsule || e.modifiers) return null
  if (!e.terms.every((term) => (term as ASTNode).type === 'Identifier')) return null
  const name = ctx.nameOf(e.body)
  return name ? { name, body: e.body } : null
}

function readSequence(sequence: SequenceNode, ctx: ReadContext): PartValue {
  const fields: Record<string, PartValue> = {}
  const items: PartValue[] = []
  let named = false
  const put = (name: string, value: PartValue): void => {
    named = true
    let key = name
    for (let n = 2; key in fields; n++) key = `${name}[${n}]`
    fields[key] = value
  }
  for (const expr of sequence.expressions) {
    const term = soleTerm(expr)
    const field = term && (term.type === 'Binding' || term.type === 'Annotation') ? (term as BindingNode | AnnotationNode) : null
    const name = field ? fieldName(field) : null
    if (field && name) {
      put(name, field.type === 'Binding' ? read(field.value, ctx) : field.value ? read(field.value as ASTNode, ctx) : true)
      continue
    }
    const held = namedBody(expr, ctx)
    if (held) put(held.name, read(held.body, ctx))
    else items.push(read(expr, ctx))
  }
  if (!named) return items
  if (items.length) fields._ = items
  return fields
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
  const pairs = [...scanPairLabels(source).pairs].sort((a, b) => a.open.at - b.open.at)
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
      const part: Part = { key: keyFor(parent, name), name, kind: KIND_WORD[pair.kind] ?? 'body', line: lineAt(starts, span[0]), span, parent, containers: [] }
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

  const compiled = (part: Part, phase: PartPhase): CompiledPart => {
    const out: CompiledPart = {
      schema: PARTIAL_COMPILE_SCHEMA,
      ...refOf(part),
      phase,
      status: phase === 'semantic' ? 'complete' : 'partial',
      selector: partSelector(part.key, phase),
      span: part.span,
    }
    if (phase === 'lex') return out
    out.parts = [...part.containers, ...fieldsOf(part)].sort(bySpan).map(refOf)
    if (phase === 'parse') return out
    if (part.field) {
      const { node, ctx } = part.field
      out.value = node.type === 'Binding' ? read(node.value, ctx) : node.value ? read(node.value as ASTNode, ctx) : true
    } else {
      const found = readOf(part)
      out.value = found ? read(found.node, found.ctx) : { '~': source.slice(part.span[0], part.span[1]).trim() }
    }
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
      if (!sel) throw new Error(`partial compile: ${JSON.stringify(selector)} is not foo, foo{ or foo.}`)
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
      return [...containers.filter((c) => endsWith(c.key, sel.path)), ...fields].sort(bySpan).map((part) => compiled(part, sel.phase))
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
