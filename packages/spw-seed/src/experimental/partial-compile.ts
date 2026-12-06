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
 * < > concept. Static zero-parse indexing lives in part-index.ts; selector
 * syntax in part-selector.ts; body reading in part-reading.ts; Spw card
 * rendering in part-card.ts. Browser-safe.
 */

import { textHash } from '../canonical/content-hash'
import { getNodeChildren } from '../instrumentation/audit'
import { parse } from '../parser'
import { applyDialectPreprocess } from '../dialect/detect'
import { resolveSurfaceProfile } from '../dialect/syntax-stack'
import type { ASTNode } from '../types'
import type { ProgressiveProductStatus } from '../ir/progressive'
import type { AnnotationNode, BindingNode } from '../types/ast/nodes'
import { anchorAtOffset, pairIdentifier, scanAnchorOffsets, writtenHead } from './address'
import {
  bySpan,
  indexMentions,
  innermostContainer,
  lineAt,
  matchesOwnPath,
  refOf,
  scanContainerTree,
  sliceHas,
  type IndexedPart,
  type PartRef,
} from './part-index'
import { fieldName, holdsContainer, read, readReferences, type PartValue, type ReadContext, type WrittenReference } from './part-reading'
import {
  KEY_SEGMENT,
  PARTIAL_COMPILE_SCHEMA,
  PART_PHASES,
  PART_READINGS,
  parsePartSelector,
  partSelector,
  segmentsEndWith,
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
export type { PartRef } from './part-index'
export type { PartValue, WrittenReference } from './part-reading'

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

const CONTAINER_TYPES = new Set(['Body', 'Frame', 'Scope'])

export function partTable(source: string, options: PartTableOptions = {}): PartTable {
  const profile = resolveSurfaceProfile(source, { path: options.path })
  const rewritten = profile.metasyntax.newlineAsSpace && applyDialectPreprocess(source, profile.dialect, true) !== source
  const parseOptions = { eventPolicy: 'none' as const, dialect: profile.dialect, path: options.path }
  const { root, containers, pairAt, starts, keyFor } = scanContainerTree(source)

  let mentions: Map<string, number[]> | null = null
  let anchorIndex: Array<{ offset: number; anchor: string }> | null = null
  let parses = 0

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

  const readOf = (part: IndexedPart): { node: ASTNode; ctx: ReadContext } | null => {
    if (part === root) return (rootRead ??= parseText(0, source.length))
    if (!nodes.has(part.span[0])) parseText(part.span[0], part.span[1])
    const found = nodes.get(part.span[0])
    return found && found.node.span.end.offset + found.ctx.base === part.span[1] ? found : null
  }

  /** Open a part: find the fields directly inside it, stopping at the named containers it holds. */
  const fieldsOf = (part: IndexedPart): IndexedPart[] => {
    if (part.kind === 'field') return []
    if (part.fields) return part.fields
    const found: IndexedPart[] = []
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

  /** Open parts outer first, so the parse of an outer part serves every part inside it. */
  const openAll = (parts: IndexedPart[]): void => {
    for (const part of [...parts].sort(bySpan)) fieldsOf(part)
  }

  /** Find containers in scope that mention the final segment of `path` as a field. */
  const candidateHolders = (path: readonly string[]): IndexedPart[] => {
    const parentPath = path.slice(0, -1)
    const scope = path.length === 1 ? [root, ...containers] : containers.filter((c) => segmentsEndWith(c.segments, parentPath))
    const inScope = new Set(scope)
    const holders = new Set<IndexedPart>()
    mentions ??= indexMentions(source)
    for (const at of mentions.get(writtenName(path[path.length - 1]!)) ?? []) {
      const holder = innermostContainer(root, at)
      if (inScope.has(holder)) holders.add(holder)
    }
    return [...holders]
  }

  /** The node a part is read from and the parse it came from; null where the parser could not structure it. */
  const nodeOf = (part: IndexedPart): { node: ASTNode | undefined; ctx: ReadContext } | null => {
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
    for (const holder of candidateHolders(segments)) {
      const field = fieldsOf(holder).find((f) => segmentsEndWith(f.segments, segments))
      if (field) return field.key
    }
    return undefined
  }

  const modeOf = (part: IndexedPart): PartMode => {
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

  const sceneOf = (part: IndexedPart): PartScene => {
    const holders: string[] = []
    for (let holder = part.parent; holder && holder !== root; holder = holder.parent) holders.unshift(holder.key)
    const beside = (part.parent ?? root).containers.filter((c) => c !== part).map((c) => c.key)
    anchorIndex ??= scanAnchorOffsets(source)
    return { holders, anchor: anchorAtOffset(anchorIndex, part.span[0]), beside }
  }

  const refsOf = (part: IndexedPart): PartReference[] => {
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

  const compiled = (part: IndexedPart, reading: PartReading): CompiledPart => {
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
    const holders = candidateHolders(sel.path)
    openAll(holders)
    const fields = holders.flatMap((holder) => holder.fields ?? []).filter((f) => segmentsEndWith(f.segments, sel.path))
    return [...containers.filter((c) => segmentsEndWith(c.segments, sel.path)), ...fields]
      .sort(bySpan)
      .map((part) => compiled(part, sel.reading))
  }

  const hashOf = (selectorOrKey: string): string | null => {
    const sel = parsePartSelector(selectorOrKey)
    if (!sel) return null
    const exactKey = sel.path.join('.')
    const container =
      containers.find((c) => c.key === exactKey) ??
      containers.find((c) => segmentsEndWith(c.segments, sel.path))
    if (container) return textHash(source.slice(container.span[0], container.span[1]))
    for (const holder of candidateHolders(sel.path)) {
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
      const inner = innermostContainer(root, offset)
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
