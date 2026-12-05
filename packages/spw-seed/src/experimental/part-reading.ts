/**
 * A part's text read into plain data (spw.partial-compile/1's semantic reading),
 * and the references it writes. partial-compile.ts decides which parse a part is
 * read from; this module reads a node it is given and never parses.
 *
 * The body reading, with each fold it makes and why:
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
 * Browser-safe.
 */

import { getNodeChildren } from '../instrumentation/audit'
import { decodeQuotedToken } from '../query/quoted'
import type { ASTNode } from '../types'
import type { AnnotationNode, BindingNode, BodyNode, ExpressionNode, FrameNode, LiteralNode, OperationNode, ParameterNode, PathRefNode, ReferenceNode, SequenceNode } from '../types/ast/nodes'

export type PartValue = string | number | boolean | null | PartValue[] | { [key: string]: PartValue }

/** A reference a part writes: a path ref (~"file.spw#door") or a reference (@door, @root/x). */
export interface WrittenReference {
  kind: 'path' | 'reference'
  /** As written, mark included. */
  text: string
  /** A path ref's path before its fragment; empty for ~"#door". */
  path?: string
  /** A path ref's fragment, or a reference's last name. */
  name?: string
  /** The surface line it is written on. */
  line?: number
}

/** The single term of an expression that holds nothing else, or null. */
export function soleTerm(expr: ExpressionNode): ASTNode | null {
  const e = expr as ExpressionNode & { frame?: unknown; scope?: unknown; capsule?: unknown; body?: unknown }
  if (e.terms.length !== 1 || e.connectors.length > 0 || e.frame || e.scope || e.capsule || e.body || e.modifiers) return null
  return e.terms[0] as ASTNode
}

export function isFacet(node: ASTNode): node is OperationNode & { body: BodyNode } {
  const op = node as OperationNode
  return node.type === 'Operation' && op.operator.value === '.' && !!op.body && !op.frame && !op.operatorLabel && !op.modifiers
}

/** A field's value when it is a container: the container is the part, not the field. */
export function holdsContainer(value: ExpressionNode): boolean {
  const term = soleTerm(value)
  return !!term && (isFacet(term) || term.type === 'Body' || term.type === 'Frame')
}

export function fieldName(node: BindingNode | AnnotationNode): string | null {
  if (node.type === 'Annotation') return `~#${node.name.value}`
  const key = node.key as ASTNode & { token?: { type: string; value: string } }
  if (key.type === 'Identifier' && key.token) return key.token.value
  if (key.type === 'Literal' && key.token?.type === 'STRING') return decodeQuotedToken(key.token.value)
  return null
}

/** One parse: the text it read, where that text starts in the surface, and the address's names for its containers. */
export interface ReadContext {
  source: string
  base: number
  nameOf(node: ASTNode): string | null
}

export function read(node: ASTNode | undefined, ctx: ReadContext): PartValue {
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

/** Every reference written inside a node, in source order, with its offset in the parsed text. */
export function readReferences(node: ASTNode, ctx: ReadContext): Array<WrittenReference & { at: number; target?: string; rooted?: boolean }> {
  const out: Array<WrittenReference & { at: number; target?: string; rooted?: boolean }> = []
  const visit = (n: ASTNode): void => {
    if (n.type === 'PathRef') {
      const ref = n as PathRefNode
      const written = decodeQuotedToken(ref.path.token.value)
      const hash = written.indexOf('#')
      out.push({
        kind: 'path',
        at: n.span.start.offset,
        text: ctx.source.slice(n.span.start.offset, n.span.end.offset).trim(),
        path: hash < 0 ? written : written.slice(0, hash),
        ...(hash < 0 ? {} : { name: written.slice(hash + 1) }),
      })
    } else if (n.type === 'Reference') {
      const ref = n as ReferenceNode
      const raw = ref.raw ?? ref.path.map((t) => t.value).join('/')
      const rooted = raw.includes('/')
      out.push({
        kind: 'reference',
        at: n.span.start.offset,
        text: ctx.source.slice(n.span.start.offset, n.span.end.offset).trim(),
        name: raw.split(/[/.]/).pop() ?? raw,
        target: rooted ? undefined : raw,
        rooted,
      })
    }
    for (const child of getNodeChildren(n)) visit(child)
  }
  visit(node)
  return out
}

const WORD = /^(?:~#)?[A-Za-z_][A-Za-z0-9_-]*$/

/**
 * A body reading written back as Spw meant to read to the same value (on
 * 2026-12-05 it did for 91–98% of container values across three corpora; the
 * misses are not yet sorted): records as
 * .{ key: value }, lists as [ a, b ], text quoted, numbers and booleans bare, an
 * unread form as its own source, items beside fields as bare items, a repeated
 * key (door[2]) as the key written again. Literal indexed keys without an
 * unindexed sibling (chapter[1]) stay quoted so their index is preserved. The
 * folds that do not come back: null (what an empty field reads as) is written _
 * and reads back unread, { '~': '_' }; an empty record is written .{ } and reads
 * back as an empty list.
 */
export function writePartValue(value: PartValue): string {
  if (value === null) return '_'
  if (typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return `[ ${value.map(writePartValue).join(', ')} ]`
  const entries = Object.entries(value)
  if (entries.length === 1 && entries[0]![0] === '~' && typeof entries[0]![1] === 'string') return entries[0]![1]
  const keys = new Set(entries.map(([key]) => key))
  const out: string[] = []
  for (const [key, field] of entries) {
    if (key === '_' && Array.isArray(field)) {
      out.push(...field.map(writePartValue))
      continue
    }
    const dup = /^(.+)\[(\d+)\]$/.exec(key)
    const name = dup && Number(dup[2]) >= 2 && keys.has(dup[1]!) ? dup[1]! : key
    out.push(`${WORD.test(name) ? name : JSON.stringify(name)}: ${writePartValue(field)}`)
  }
  return out.length ? `.{ ${out.join(' ')} }` : '.{ }'
}
