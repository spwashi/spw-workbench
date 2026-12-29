import { parse, type ParseOutput } from './parser'
import type {
  ExpressionNode,
  IdentifierNode,
  OperationNode,
  Position,
  ReferenceNode,
  SeedNode,
  Span,
  TermNode,
} from './types'
import {
  normalizePerspective,
  preserveExpressionConstruction,
  preserveTermConstruction,
} from './normalize-construction'
import type { ONFNode } from './types/ast/onf'
import { withCoupling } from './types/coupling'

export interface DesugarResult {
  source: string
  ast: ParseOutput<SeedNode>
}

export type DesugarRule = 'guillemet' | 'label-sugar' | 'intrinsic-sugar'

/** One disjoint rewrite interval mapping original authored UTF-16 offsets to prepared offsets. */
export interface DesugarRewriteSpan {
  rule: DesugarRule
  authoredStart: number
  authoredEnd: number
  preparedStart: number
  preparedEnd: number
}

export interface DesugarMapResult {
  source: string
  changed: boolean
  rewrites: DesugarRewriteSpan[]
}

export type PreparedSpanMapping =
  | { status: 'authored'; authored: Span }
  | { status: 'rewritten'; authored: Span; prepared: Span; rewriteRule?: DesugarRule }
  | { status: 'generated'; enclosingAuthored: Span; prepared: Span; rewriteRule: DesugarRule }

export type AuthoredOffsetMapping =
  | { status: 'authored'; preparedOffset: number }
  | { status: 'rewritten'; edit: DesugarRewriteSpan }

interface LineTable {
  starts: number[]
}

function buildLineTable(text: string): LineTable {
  const starts = [0]
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) starts.push(i + 1)
  }
  return { starts }
}

function positionAtOffset(table: LineTable, offset: number): Position {
  const starts = table.starts
  let lo = 0
  let hi = starts.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1
    if (starts[mid]! <= offset) lo = mid
    else hi = mid - 1
  }
  return {
    offset,
    line: lo + 1,
    column: offset - starts[lo]! + 1,
  }
}

export function spanFromOffsets(text: string, start: number, end: number, table?: LineTable): Span {
  const t = table ?? buildLineTable(text)
  return {
    start: positionAtOffset(t, start),
    end: positionAtOffset(t, end),
  }
}

interface RawReplacement {
  prevStart: number
  prevEnd: number
  nextStart: number
  nextEnd: number
  rule: DesugarRule
}

function applyDesugarPass(
  prevText: string,
  prevRewrites: DesugarRewriteSpan[],
  pattern: RegExp,
  rule: DesugarRule,
  replaceMatch: (match: RegExpExecArray) => string,
): { text: string; rewrites: DesugarRewriteSpan[] } {
  pattern.lastIndex = 0
  const raw: RawReplacement[] = []
  let out = ''
  let lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = pattern.exec(prevText)) !== null) {
    const prevStart = match.index
    const prevEnd = prevStart + match[0].length
    const replacement = replaceMatch(match)
    out += prevText.slice(lastIndex, prevStart)
    const nextStart = out.length
    out += replacement
    const nextEnd = out.length
    raw.push({ prevStart, prevEnd, nextStart, nextEnd, rule })
    lastIndex = prevEnd
  }
  if (raw.length === 0) return { text: prevText, rewrites: prevRewrites }
  out += prevText.slice(lastIndex)

  const mapPrevToAuthored = (pos: number, side: 'start' | 'end'): number => {
    let delta = 0
    for (const edit of prevRewrites) {
      if (pos > edit.preparedStart && pos < edit.preparedEnd) {
        return side === 'start' ? edit.authoredStart : edit.authoredEnd
      }
      if (edit.preparedEnd <= pos) {
        delta += (edit.authoredEnd - edit.authoredStart) - (edit.preparedEnd - edit.preparedStart)
      } else {
        break
      }
    }
    return pos + delta
  }

  const mapPrevToNext = (pos: number, side: 'start' | 'end'): number => {
    let delta = 0
    for (const edit of raw) {
      if (pos > edit.prevStart && pos < edit.prevEnd) {
        return side === 'start' ? edit.nextStart : edit.nextEnd
      }
      if (edit.prevEnd <= pos) {
        delta += (edit.nextEnd - edit.nextStart) - (edit.prevEnd - edit.prevStart)
      } else {
        break
      }
    }
    return pos + delta
  }

  const combined: DesugarRewriteSpan[] = [
    ...prevRewrites.map(edit => ({
      rule: edit.rule,
      authoredStart: edit.authoredStart,
      authoredEnd: edit.authoredEnd,
      preparedStart: mapPrevToNext(edit.preparedStart, 'start'),
      preparedEnd: mapPrevToNext(edit.preparedEnd, 'end'),
    })),
    ...raw.map(edit => ({
      rule: edit.rule,
      authoredStart: mapPrevToAuthored(edit.prevStart, 'start'),
      authoredEnd: mapPrevToAuthored(edit.prevEnd, 'end'),
      preparedStart: edit.nextStart,
      preparedEnd: edit.nextEnd,
    })),
  ]

  combined.sort((a, b) => a.authoredStart - b.authoredStart || a.preparedStart - b.preparedStart)
  const merged: DesugarRewriteSpan[] = []
  for (const edit of combined) {
    const prev = merged[merged.length - 1]
    if (prev && (edit.authoredStart < prev.authoredEnd || edit.preparedStart < prev.preparedEnd)) {
      prev.authoredEnd = Math.max(prev.authoredEnd, edit.authoredEnd)
      prev.preparedEnd = Math.max(prev.preparedEnd, edit.preparedEnd)
    } else {
      merged.push({ ...edit })
    }
  }
  return { text: out, rewrites: merged }
}

/**
 * Apply sugar/alias rewrites to Spw source while tracking exact authored ↔ prepared
 * UTF-16 rewrite intervals.
 * - «phrase» -> `phrase`
 * - A{} -> {_A }_A
 * - ?_op -> ?(op)
 */
export function desugarWithMap(source: string): DesugarMapResult {
  let state: { text: string; rewrites: DesugarRewriteSpan[] } = { text: source, rewrites: [] }
  state = applyDesugarPass(state.text, state.rewrites, /«([^»]*)»/g, 'guillemet', m => `\`${m[1]}\``)
  state = applyDesugarPass(
    state.text,
    state.rewrites,
    /([A-Za-z][A-Za-z0-9_-]*)\s*\{\s*\}/g,
    'label-sugar',
    m => `{_${m[1]} }_${m[1]}`,
  )
  state = applyDesugarPass(
    state.text,
    state.rewrites,
    /([!?*^~=@])_([A-Za-z][A-Za-z0-9_-]*)/g,
    'intrinsic-sugar',
    m => `${m[1]}(${m[2]})`,
  )
  return {
    source: state.text,
    changed: state.text !== source,
    rewrites: state.rewrites,
  }
}

/**
 * Map a half-open UTF-16 span in desugared (prepared) text back to original authored coordinates.
 * Never returns prepared offsets as authored spans: any span whose endpoint falls strictly inside
 * a generated replacement is explicitly marked `generated` with its enclosing authored rewrite span.
 */
export function mapPreparedSpanToAuthored(
  preparedSpan: Span,
  rewrites: readonly DesugarRewriteSpan[],
  authoredText: string,
  authoredTable?: LineTable,
): PreparedSpanMapping {
  const pStart = preparedSpan.start.offset
  const pEnd = preparedSpan.end.offset
  const table = authoredTable ?? buildLineTable(authoredText)

  if (rewrites.length === 0) {
    return { status: 'authored', authored: spanFromOffsets(authoredText, pStart, pEnd, table) }
  }

  // Check if either endpoint lands strictly inside a generated rewrite replacement.
  for (const edit of rewrites) {
    const startInside = pStart > edit.preparedStart && pStart < edit.preparedEnd
    const endInside = pEnd > edit.preparedStart && pEnd < edit.preparedEnd
    if (startInside || endInside) {
      return {
        status: 'generated',
        enclosingAuthored: spanFromOffsets(authoredText, edit.authoredStart, edit.authoredEnd, table),
        prepared: preparedSpan,
        rewriteRule: edit.rule,
      }
    }
  }

  let startDelta = 0
  let endDelta = 0
  let touchedEdits = 0
  let singleRule: DesugarRule | undefined
  for (const edit of rewrites) {
    const diff = (edit.authoredEnd - edit.authoredStart) - (edit.preparedEnd - edit.preparedStart)
    if (edit.preparedEnd <= pStart) {
      startDelta += diff
      endDelta += diff
    } else if (edit.preparedStart >= pStart && edit.preparedEnd <= pEnd) {
      endDelta += diff
      touchedEdits += 1
      singleRule = touchedEdits === 1 ? edit.rule : undefined
    } else {
      break
    }
  }

  const aStart = pStart + startDelta
  const aEnd = pEnd + endDelta
  const authored = spanFromOffsets(authoredText, aStart, aEnd, table)
  if (touchedEdits === 0) {
    return { status: 'authored', authored }
  }
  return {
    status: 'rewritten',
    authored,
    prepared: preparedSpan,
    ...(singleRule ? { rewriteRule: singleRule } : {}),
  }
}

/** Map an original authored UTF-16 offset to its prepared offset or covering desugar rewrite. */
export function mapAuthoredOffsetToPrepared(
  authoredOffset: number,
  rewrites: readonly DesugarRewriteSpan[],
): AuthoredOffsetMapping {
  let delta = 0
  for (const edit of rewrites) {
    if (authoredOffset >= edit.authoredStart && authoredOffset < edit.authoredEnd) {
      return { status: 'rewritten', edit }
    }
    if (edit.authoredEnd <= authoredOffset) {
      delta += (edit.preparedEnd - edit.preparedStart) - (edit.authoredEnd - edit.authoredStart)
    } else {
      break
    }
  }
  return { status: 'authored', preparedOffset: authoredOffset + delta }
}

/**
 * Apply sugar/alias rewrites to Spw source before parsing.
 * - A{} -> {_A }_A
 * - ?_op -> ?(op)
 */
export function desugar(source: string): string {
  return desugarWithMap(source).source
}

/**
 * Parse with desugaring step.
 */
export function parseDesugared(input: string): DesugarResult {
  const normalized = desugar(input)
  return { source: normalized, ast: parse(normalized) }
}

import type { ASTNode } from './types/ast'
import type { ModifierKind } from './types'

function frameScalar(node: any): unknown {
  if (!node || typeof node !== 'object') return undefined

  switch (node.type) {
    case 'Literal':
      return node.token?.value
    case 'Identifier':
      return node.token?.value
    case 'Reference':
      return node.raw ?? node.path?.map((part: any) => part.value).join('.')
    case 'PathRef':
      return node.path?.token?.value
    case 'ProseChunk':
      return node.text
    case 'Expression':
      if (node.terms?.length === 1) {
        return frameScalar(node.terms[0])
      }
      return undefined
    case 'Parameter':
      return frameScalar(node.value)
    default:
      return undefined
  }
}

function extractFrameBindings(frame: any, property = false): Record<string, unknown> {
  if (!frame?.content || !Array.isArray(frame.content)) {
    return {}
  }

  const bindings: Record<string, unknown> = {}
  let positionalAssigned = false

  for (const item of frame.content) {
    if (!item || typeof item !== 'object') {
      continue
    }

    if (item.type === 'Parameter') {
      const paramValue = frameScalar(item.value)
      const paramName = item.name?.value
      if (paramName && paramValue !== undefined) {
        bindings[paramName] = paramValue
        continue
      }
      if (!positionalAssigned && paramValue !== undefined) {
        // Only an unnamed argument supplies shorthand. An explicit path wins in either order.
        if (property) bindings.path ??= paramValue
        bindings.value = paramValue
        positionalAssigned = true
      }
      continue
    }

    const scalar = frameScalar(item)
    if (!positionalAssigned && scalar !== undefined) {
      if (property) bindings.path ??= scalar
      bindings.value = scalar
      positionalAssigned = true
    }
  }

  return bindings
}

function extractValence(op: any): ModifierKind[] | undefined {
  const modifiers = op.modifiers?.modifiers
  if (!Array.isArray(modifiers) || modifiers.length === 0) {
    return undefined
  }

  return modifiers
    .map((modifier: any) => modifier.value)
    .filter((modifier: unknown): modifier is ModifierKind => typeof modifier === 'string')
}

/** Keep an expression charge-sign on the normalized node that represents that expression. */
function stampExpressionCharge(expr: ExpressionNode, node: ONFNode): ONFNode {
  const valence = extractValence(expr)
  if (!valence || valence.length === 0) return node
  return { ...node, frames: { ...node.frames, valence } }
}

/**
 * Normalize an AST to Operator Normal Form.
 * Converts structural nodes (Operation, Capsule, Expression) into uniform σ(args)[frames].
 *
 * @see docs/theory/spw/onf.spw (tiered normalization)
 */
export function normalizeToONF(node: ASTNode): ONFNode {
  return normalizeNode(node, normalizeToONF)
}

/** Observe each AST-to-ONF lowering without adding metadata to the normalized form. */
export function observeNormalization(
  node: ASTNode,
  observe: (input: ASTNode, output: ONFNode) => void,
): ONFNode {
  function visit(input: ASTNode): ONFNode {
    const output = normalizeNode(input, visit)
    observe(input, output)
    return output
  }
  return visit(node)
}

/** Only an open prefix chain accepts an incoming operand. Inspect the AST
 * before lowering, while references, labels and explicit subjects are distinct. */
function pipeInput(term: TermNode, target: ONFNode): ONFNode['frames']['pipe'] {
  let depth = 0
  while (term.type === 'Operation') {
    if (term.position === 'postfix' || term.operatorLabel || term.observer ||
        term.scope || term.capsule || term.linePayload || term.operator.value === '<>') return
    if (term.body) {
      return term.operator.value === '?' && !term.subject ? { depth, role: 'condition' } : undefined
    }
    if (!term.subject) {
      const quote = term.operator.value === '$' && target.frames.value === 'form'
      return { depth, role: quote ? 'form' : 'operand' }
    }
    if (term.subject.type !== 'Operation' || target.args.length !== 1) return
    term = term.subject
    target = target.args[0]!
    depth++
  }
}

function normalizeNode(node: ASTNode, lower: (node: ASTNode) => ONFNode): ONFNode {
  switch (node.type) {
    case 'Seed':
      return lower((node as any).expression)

    case 'Expression': {
      const expr = node as ExpressionNode
      let normalized: ONFNode
      if (!expr.connectors || expr.connectors.length === 0) {
        if (expr.terms && expr.terms.length > 0) {
          normalized = preserveExpressionConstruction(expr, lower(expr.terms[0]!), lower)
        } else {
          const hole: ONFNode = {
            sigil: '_',
            args: [],
            frames: { reg: expr.modifiers ? 'charge' : 'empty' },
          }
          normalized = preserveExpressionConstruction(expr, hole, lower)
        }
      } else {
        let current = lower(expr.terms[0]!)
        for (let i = 0; i < expr.connectors.length; i++) {
          const connector = expr.connectors[i]!.value
          const next = expr.terms[i + 1]
          // A trailing separator can end a path or an unfinished chain.
          // Preserve the missing side without treating it as an authored _.
          const right: ONFNode = next ? lower(next) : { sigil: '_', args: [], frames: { reg: 'empty' } }
          const pipe = next && connector === '->' ? pipeInput(next, right) : undefined
          const reg = connector === '/' ? 'proj' : 'conn'
          current = {
            sigil: connector as any,
            args: [current, right],
            frames: pipe ? { reg, pipe } : { reg }
          }
        }
        normalized = preserveExpressionConstruction(expr, current, lower)
      }
      return stampExpressionCharge(expr, normalized)
    }

    case 'Operation': {
      const op = node as OperationNode
      if (op.observer) return normalizePerspective(op, lower)
      const sigil = op.operator.value
      const args: ONFNode[] = []
      if (op.subject) args.push(lower(op.subject))
      if (op.scope) args.push(lower(op.scope))
      if (op.capsule) args.push(lower(op.capsule))
      if (op.body) args.push(lower(op.body))
      if (op.linePayload) args.push(lower(op.linePayload))
      const frameArgs: ONFNode[] = op.frame
        ? (op.frame.content ?? []).map((content: any) => lower(content))
        : []

      // The explicit couple operator uses its Frame as an operand list. Other
      // Acts retain Frame content as metadata under frames.bound.
      if (sigil === '<>' && frameArgs.length > 0) {
        args.push(...frameArgs)
      }

      // Preferred Act×Bound products: #[] set, .{} facet (machine-facing reg ids).
      let reg = 'op'
      const hasFrameOnly = Boolean(op.frame && !op.body && !op.subject)
      const hasBodyOnly = Boolean(op.body && !op.frame && !op.subject)
      switch (sigil) {
        case '!': reg = 'hydrate'; break
        case '~': reg = 'defer'; break
        case '*': reg = 'collapse'; break
        case '=': reg = 'config'; break
        case '@': reg = 'observe'; break
        case '#': reg = hasFrameOnly ? 'set' : 'resonate'; break
        case '&': reg = 'merge'; break
        case '^': reg = 'integrate'; break
        case '?': reg = 'probe'; break
        case '%': reg = 'measure'; break
        case '$': reg = 'substrate'; break
        case '.': reg = hasBodyOnly ? 'facet' : 'property'; break
        case '<>': reg = 'couple'; break
      }

      let frames: Record<string, unknown> = {
        reg,
        ...extractFrameBindings(op.frame, sigil === '.'),
      }

      // Digraph <> is an operator coupling. Zero operands means arity 0, not an empty Bound.
      if (sigil === '<>') {
        frames = withCoupling(frames, 'couple', {
          args,
          argCount: args.length,
        })
      }

      // Multi-arm frame content as select product (named params + bare arms).
      if (op.frame && frameArgs.length > 1) {
        frames.select = {
          armCount: frameArgs.length,
          named: frameArgs.filter((a: any) => a?.frames?.reg === 'parameter' && a?.frames?.name).length,
        }
      }

      // Placement is the Act's side of its Bound, which is not always its side
      // of the subject: `x%[count]` is postfix to `x` (fixity) but writes `%`
      // before its frame (actPlacement prefix), unlike `x[count]%`.
      const afterMark = new Set<string>(op.afterMark ?? [])
      const placementOf = (slot: 'frame' | 'body') =>
        afterMark.has(slot) ? 'prefix' : op.position === 'postfix' ? 'postfix' : 'prefix'

      // Preserve the paired-boundary side of an Act·Frame product.
      if (op.frame && !op.body) {
        frames.bound = withCoupling({}, 'frame', {
          args: frameArgs,
          argCount: frameArgs.length,
          actPlacement: placementOf('frame'),
          product: hasFrameOnly && (sigil === '#' || sigil === '&' || sigil === '?') ? 'select' : undefined,
        }).coupling
      }

      // Act·Body product (e.g. .{} facet, &{} wrap). `=` is handled below as a
      // bias edge so its body coupling is stamped uniformly whether or not an
      // anchor (subject) or axis (frame) decorates it.
      if (op.body && !op.frame && sigil !== '=') {
        const bodyArgs: ONFNode[] = op.body.sequence
          ? op.body.sequence.expressions.map((e: any) => lower(e))
          : []
        frames.bound = withCoupling({}, 'body', {
          args: bodyArgs,
          argCount: bodyArgs.length,
          actPlacement: placementOf('body'),
          product: hasBodyOnly && sigil === '.' ? 'facet' : undefined,
        }).coupling
      }

      // Bias edge: `=`+body is a verb-neutral directed edge. The body carries the
      // ranked targets; an optional subject is the anchor (from-pole, elided =
      // enclosing node) and an optional frame `[reg=…]` is the axis. The product
      // tag names the shape only — no verb (resolve/rewrite/template) lives here;
      // consumers interpret the edge. See readBias() and .spw/registries/bias-product.spw.
      if (sigil === '=' && op.body) {
        const bodyArgs: ONFNode[] = op.body.sequence
          ? op.body.sequence.expressions.map((e: any) => lower(e))
          : []
        frames.bound = withCoupling({}, 'body', {
          args: bodyArgs,
          argCount: bodyArgs.length,
          actPlacement: placementOf('body'),
          product: 'bias',
        }).coupling
      }

      const valence = extractValence(op)
      if (valence && valence.length > 0) {
        frames.valence = valence
      }
      if (op.operatorLabel?.value) {
        frames.label = op.operatorLabel.value
      }
      if (op.coupling) {
        frames.couplingMode = op.coupling
      }
      if (op.position === 'prefix' || op.position === 'postfix') {
        frames.fixity = op.position
      }

      return { sigil: sigil as any, args, frames }
    }

    case 'Capsule': {
      const cap = node as any
      const open = cap.open?.value ?? '<'
      const bodyArgs: ONFNode[] = (cap.body && cap.body.sequence)
        ? cap.body.sequence.expressions.map((e: any) => lower(e))
        : []

      // Preferred Act×Bound idioms keep their register; Bounds carry structural fill data.
      if (open === '#[') {
        return {
          sigil: '#',
          args: bodyArgs,
          frames: withCoupling({ reg: 'set' }, 'frame', { args: bodyArgs, argCount: bodyArgs.length }),
        }
      }
      if (open === '.{') {
        return {
          sigil: '.',
          args: bodyArgs,
          frames: withCoupling({ reg: 'facet' }, 'body', { args: bodyArgs, argCount: bodyArgs.length }),
        }
      }

      // Channel atom: identifier tag or literal (quantitative / quoted label).
      let channel: string | undefined = cap.tag?.value
      let channelKind: 'id' | 'number' | 'string' | 'boolean' | undefined =
        channel !== undefined ? 'id' : undefined
      if (cap.channel?.type === 'Literal') {
        channel = String(cap.channel.token?.value ?? '')
        const lt = cap.channel.token?.type
        channelKind =
          lt === 'NUMBER' ? 'number' : lt === 'BOOLEAN' ? 'boolean' : 'string'
      } else if (cap.channel?.type === 'Identifier') {
        channel = cap.channel.token?.value ?? channel
        channelKind = 'id'
      }

      const left = cap.left ? lower(cap.left) : undefined
      const right = cap.right ? lower(cap.right) : undefined
      const medial = Boolean(cap.placement === 'medial' || left || right)
      const args: ONFNode[] = medial
        ? ([left, right].filter(Boolean) as ONFNode[])
        : bodyArgs

      // Shell tag/channel alone is not interior occupancy (form-ladder law).
      // Medial arms and body interiors are inhabited payload.
      const occupancy = medial || bodyArgs.length > 0 ? 'inhabited' : 'empty'
      const payload = medial
        ? args.length >= 2
          ? 'multi'
          : args.length === 1
            ? 'term'
            : 'void'
        : bodyArgs.length > 0
          ? bodyArgs.length > 1
            ? 'multi'
            : 'term'
          : 'void'

      // Preserve optional capsule frame (membrane + selection arms) without losing body.
      const frameArgs: ONFNode[] = cap.frame
        ? (cap.frame.content ?? []).map((c: any) => lower(c))
        : []
      const capsuleFrames: Record<string, unknown> = {
        reg: medial ? 'composite' : 'capsule',
        placement: medial ? 'medial' : 'shell',
        ...(channel !== undefined ? { tag: channel, channel, channelKind } : {}),
        ...(bodyArgs.length > 0 ? { hasBody: true } : {}),
        ...(frameArgs.length > 0
          ? {
              bound: withCoupling({}, 'frame', {
                args: frameArgs,
                argCount: frameArgs.length,
                actPlacement: 'membrane',
              }).coupling,
            }
          : {}),
      }

      return {
        sigil: '<' as any,
        args,
        frames: withCoupling(
          capsuleFrames,
          'capsule',
          { args, argCount: args.length, occupancy, payload } as any,
        ),
      }
    }

    case 'Stream': {
      const stream = node as any
      const args: ONFNode[] = stream.sequence
        ? stream.sequence.expressions.map((e: any) => lower(e))
        : []
      // Historical ? sigil borrow; coupling.form/kind disambiguate Stream from Wonder.
      const sinkNode = stream.sink ? lower(stream.sink) : undefined
      // Fold/head: multi-arg streams expose foldReady when argCount > 1.
      return {
        sigil: '?',
        args,
        frames: withCoupling(
          {
            ...(sinkNode ? { sink: sinkNode } : {}),
            ...(args.length > 1 ? { foldReady: true, foldKind: 'sequence' } : {}),
          },
          'stream',
          {
            args,
            argCount: args.length,
            occupancy: args.length > 0 ? 'inhabited' : 'empty',
            payload: args.length > 1 ? 'multi' : args.length === 1 ? 'term' : 'void',
          } as any,
        ),
      }
    }

    case 'Identifier': {
      const idNode = node as IdentifierNode
      const id = idNode.token.value
      const base: ONFNode = id === '_'
        ? { sigil: '_', args: [], frames: { reg: 'hole' } }
        : { sigil: '_', args: [], frames: { reg: 'id', value: id } }
      return preserveTermConstruction(idNode, base, lower)
    }

    case 'Literal': {
      const val = (node as any).token.value
      const type = (node as any).token.type
      if (type === 'PHRASE') return { sigil: '_', args: [], frames: { reg: 'phrase', value: val } }
      return { sigil: '_', args: [], frames: { reg: 'literal', value: val } }
    }

    case 'Wildcard': {
      return { sigil: '_', args: [], frames: { reg: 'hole' } }
    }

    case 'Reference': {
      const refNode = node as ReferenceNode
      const base: ONFNode = { sigil: '@', args: [], frames: { reg: 'ref', value: refNode.raw || 'ref' } }
      return preserveTermConstruction(refNode, base, lower)
    }

    case 'Annotation': {
      const ann = node as any
      const name = ann.name?.value ?? 'annotation'
      const valueArgs: ONFNode[] = ann.value ? [lower(ann.value)] : []
      return { sigil: '#', args: valueArgs, frames: { reg: 'annotation', value: name } }
    }

    case 'Particle': {
      // ⟨stance⟩#⟨aim⟩name — the particle lattice's linguistic regs:
      // `>` deixis points at the node that follows, `:` case classifies its
      // bearer's role, `!` mood asserts pragmatic force. (`~#` aspect still
      // normalizes via its legacy Annotation node.)
      const part = node as any
      const reg = part.aim === '>' ? 'deixis' : part.aim === ':' ? 'case' : 'mood'
      return { sigil: '#', args: [], frames: { reg, value: part.name?.value ?? '' } }
    }

    case 'ModifierChain': {
      const chain = node as any
      const modifiers = (chain.modifiers ?? []).map((m: any) => m.value).join(',')
      return { sigil: '_', args: [], frames: { reg: 'fold', value: modifiers } }
    }

    case 'Binding': {
      const binding = node as any
      const keyNode = lower(binding.key)
      const valueNode = lower(binding.value)
      return { sigil: '=', args: [keyNode, valueNode], frames: { reg: 'changelist' } }
    }

    case 'Bullet': {
      const bullet = node as any
      const itemNode = bullet.item
        ? lower(bullet.item)
        : { sigil: '_' as const, args: [], frames: { reg: 'empty' } }
      const markerValue = bullet.marker?.value ?? '..'
      return { sigil: '_', args: [itemNode], frames: { reg: 'marker', marker: markerValue } }
    }

    case 'PathRef': {
      const pathRef = node as any
      const pathNode = lower(pathRef.path)
      const tag = pathRef.tag?.value
      return { sigil: '@', args: [pathNode], frames: { reg: 'pathref', ...(tag ? { tag } : {}) } }
    }

    case 'Prose': {
      const prose = node as any
      const chunkArgs: ONFNode[] = (prose.chunks ?? []).map((c: any) => lower(c))
      return { sigil: '_', args: chunkArgs, frames: { reg: 'prose' } }
    }

    case 'ProseChunk': {
      const chunk = node as any
      return { sigil: '_', args: [], frames: { reg: 'text', value: chunk.text ?? '' } }
    }

    case 'NRange': {
      const nrange = node as any
      // Empty n-range: no expression → empty occupancy of kind nrange (not generic empty).
      if (!nrange.expression) {
        return {
          sigil: '_',
          args: [],
          frames: withCoupling({}, 'nrange', { occupancy: 'empty', payload: 'void' }),
        }
      }
      const exprNode = lower(nrange.expression)
      return {
        sigil: '_',
        args: [exprNode],
        frames: withCoupling({}, 'nrange', { args: [exprNode], argCount: 1 }),
      }
    }

    case 'Frame': {
      const frame = node as any
      const contentArgs: ONFNode[] = (frame.content ?? []).map((c: any) => lower(c))
      return {
        sigil: '_',
        args: contentArgs,
        frames: withCoupling({}, 'frame', { args: contentArgs, argCount: contentArgs.length }),
      }
    }

    case 'Body': {
      const body = node as any
      const bodyArgs: ONFNode[] = body.sequence
        ? body.sequence.expressions.map((e: any) => lower(e))
        : []
      return {
        sigil: '_',
        args: bodyArgs,
        frames: withCoupling({}, 'body', { args: bodyArgs, argCount: bodyArgs.length }),
      }
    }

    case 'Scope': {
      const scope = node as any
      const scopeArgs: ONFNode[] = scope.sequence
        ? scope.sequence.expressions.map((e: any) => lower(e))
        : []
      const scopeName = scope.name?.value
      return {
        sigil: '_',
        args: scopeArgs,
        frames: withCoupling(
          { ...(scopeName ? { name: scopeName } : {}), ...(scope.raw ? { raw: scope.raw } : {}) },
          'scope',
          { args: scopeArgs, argCount: scopeArgs.length },
        ),
      }
    }

    case 'Condition': {
      const cond = node as any
      const leftNode = lower(cond.left)
      const rightNode = lower(cond.right)
      const op = cond.operator?.value ?? '=='
      return { sigil: '?', args: [leftNode, rightNode], frames: { reg: 'condition', op } }
    }

    case 'Parameter': {
      const param = node as any
      const paramName = param.name?.value
      const paramValue = lower(param.value)
      return { sigil: '=', args: [paramValue], frames: { reg: 'parameter', ...(paramName ? { name: paramName } : {}) } }
    }

    case 'Match': {
      const match = node as any
      const inputNode = lower(match.input)
      const armNodes: ONFNode[] = (match.arms ?? []).map((a: any) => lower(a))
      return { sigil: '?', args: [inputNode, ...armNodes], frames: { reg: 'match' } }
    }

    case 'MatchArm': {
      const arm = node as any
      const patternNode = lower(arm.pattern)
      const handlerNode = lower(arm.handler)
      return { sigil: '_', args: [patternNode, handlerNode], frames: { reg: 'arm' } }
    }

    case 'Spread': {
      const spread = node as any
      const captureArgs: ONFNode[] = spread.capture ? [lower(spread.capture)] : []
      return { sigil: '_', args: captureArgs, frames: { reg: 'spread' } }
    }

    case 'Sequence': {
      const seq = node as any
      const exprNodes: ONFNode[] = (seq.expressions ?? []).map((e: any) => lower(e))
      if (exprNodes.length === 1) return exprNodes[0]
      return { sigil: '_', args: exprNodes, frames: { reg: 'sequence' } }
    }

    default:
      return { sigil: '_', args: [], frames: { reg: 'unknown', nodeType: node.type } }
  }
}

export type { ONFNode, FrameMap } from './types/ast/onf'
