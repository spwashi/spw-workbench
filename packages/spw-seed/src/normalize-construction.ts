import type { ASTNode, ExpressionNode, IdentifierNode, OperationNode, ReferenceNode } from './types/ast'
import type { ONFConstructionFrame, ONFNode, PostfixAttachmentKind } from './types/ast/onf'
import type { Span } from './types/position'
import type { ModifierKind } from './types/token'

const POSTFIX_KINDS = ['frame', 'body', 'scope', 'capsule'] as const

function copySpan(span: Span): Span {
  return { start: { ...span.start }, end: { ...span.end } }
}

/** Preserve same-line postfix slots attached directly to a noun/reference chain arm. */
export function preserveTermConstruction(
  term: IdentifierNode | ReferenceNode,
  head: ONFNode,
  normalize: (node: ASTNode) => ONFNode,
): ONFNode {
  const attachments = POSTFIX_KINDS.flatMap(kind => {
    const node = term[kind]
    return node ? [{ kind, node }] : []
  }).sort((a, b) => a.node.span.start.offset - b.node.span.start.offset)
  if (attachments.length === 0) return head

  const headSpan: Span = term.type === 'Identifier'
    ? copySpan(term.token.span)
    : copySpan({
        start: term.span.start,
        end: term.path[term.path.length - 1]?.span.end ?? attachments[0]!.node.span.start,
      })

  const construction: ONFConstructionFrame = {
    version: 'spw.onf.construction/1',
    source: copySpan(term.span),
    head: headSpan,
    attachments: attachments.map(({ kind, node }) => ({ kind, source: copySpan(node.span) })),
  }
  return {
    sigil: '_',
    args: [head, ...attachments.map(({ node }) => normalize(node))],
    frames: { reg: 'construction', construction },
  }
}

/** args[0] is the head; subsequent args follow the authored attachment order. */
export function preserveExpressionConstruction(
  expression: ExpressionNode,
  head: ONFNode,
  normalize: (node: ASTNode) => ONFNode,
): ONFNode {
  const attachments = POSTFIX_KINDS.flatMap(kind => {
    const node = expression[kind]
    return node ? [{ kind, node }] : []
  }).sort((a, b) => a.node.span.start.offset - b.node.span.start.offset)
  if (attachments.length === 0) return head

  const first = expression.terms[0]
  const last = expression.terms[expression.terms.length - 1]
  const construction: ONFConstructionFrame = {
    version: 'spw.onf.construction/1',
    // These spans belong to the caller's AST/source, not an invented file revision.
    source: copySpan(expression.span),
    head: copySpan(first && last ? { start: first.span.start, end: last.span.end } : expression.span),
    attachments: attachments.map(({ kind, node }) => ({ kind, source: copySpan(node.span) })),
  }
  return {
    sigil: '_',
    args: [head, ...attachments.map(({ node }) => normalize(node))],
    frames: { reg: 'construction', construction },
  }
}

/** The label names the act. The observer and body keep their roles in every slot order. */
export function normalizePerspective(op: OperationNode, lower: (node: ASTNode) => ONFNode): ONFNode {
  const observer = op.observer!
  const slots = op.slotOrder ?? []
  const valence = op.modifiers?.modifiers
    ?.map(m => m.value)
    .filter((m): m is ModifierKind => typeof m === 'string')
  return {
    sigil: '@',
    args: [lower(observer), ...slots.map(kind => lower(op[kind]!))],
    frames: {
      reg: 'perspective',
      observer: observer.token.value,
      ...(op.operatorLabel ? { label: op.operatorLabel.value, couplingMode: op.coupling } : {}),
      ...(valence && valence.length > 0 ? { valence } : {}),
      perspective: {
        version: 'spw.onf.perspective/1',
        source: copySpan(op.span),
        attachments: slots.map(kind => ({ kind, source: copySpan(op[kind]!.span) })),
      },
    },
  }
}

export interface ONFValueOmission {
  /** Argument path to the construction in the unprojected ONF. */
  path: number[]
  source: Span
  /** Each omitted attachment includes its entire subtree. */
  attachments: Array<{ kind: PostfixAttachmentKind; source: Span }>
  reason: 'postfix-attachments-not-evaluated' | 'perspective-context-not-evaluated'
}

export interface ONFValueProjectionReceipt {
  profile: 'spw.onf.value/1'
  omissions: ONFValueOmission[]
}

export function isFormQuoteONF(node: ONFNode): boolean {
  return node.sigil === '$'
    && node.frames.reg === 'substrate'
    && node.frames.value === 'form'
    && node.frames.fixity !== 'postfix'
    && !node.frames.label
}

/** Nested transforms bind their own right side. Quoted holes are data. */
function needsInput(node: ONFNode): boolean {
  if (isFormQuoteONF(node)) return false
  if (node.sigil === '_' && node.frames.reg === 'hole') return true
  if (node.frames.reg === 'conn' && String(node.sigil) === '->') {
    return !!node.args[0] && needsInput(node.args[0])
  }
  return node.args.some(needsInput)
}

/**
 * A construction contributes its head. A perspective observes its body while
 * retaining its act label, coupling mode, and valence. A `$[form]{…}` quotation
 * preserves its enclosed ONF unprojected so form reflection sees every written slot.
 */
export function projectONFForValue(node: ONFNode): { node: ONFNode; receipt: ONFValueProjectionReceipt } {
  const omissions: ONFValueOmission[] = []
  function project(current: ONFNode, path: number[]): ONFNode {
    if (isFormQuoteONF(current)) {
      return current
    }
    const pipe = current.frames.pipe
    if (current.frames.reg === 'conn' && String(current.sigil) === '->') {
      const [input, target] = current.args
      if (!input || !target) throw new Error('Invalid ONF transform: missing operand or target')
      // Substitution precedes evaluation. In particular ~ can suspend a write,
      // and $[form] can inspect an entire unevaluated pipeline, including slots.
      const left = pipe?.role === 'form' ? input : project(input, [...path, 0])
      const right = project(target, [...path, 1])
      const shared = needsInput(right)
      // A condition may also refer to its input in the successful branch.
      // Use the same binding for both sites instead of copying the left tree.
      const operand: ONFNode = shared ? { sigil: '_', args: [], frames: { reg: 'hole' } } : left
      function bind(act: ONFNode, depth: number): ONFNode {
        if (depth === 0) return { ...act, args: [operand, ...act.args] }
        const child = act.args[0]
        if (!child || act.args.length !== 1) throw new Error('Invalid ONF transform: broken prefix chain')
        return { ...act, args: [bind(child, depth - 1)] }
      }
      const applied = pipe ? bind(right, pipe.depth) : right
      if (!shared) return pipe ? applied : { ...current, args: [left, right] }
      return { ...current, args: [left, applied], frames: { reg: 'conn', bindInput: true } }
    }
    const construction = current.frames.construction
    if (current.frames.reg === 'construction' && construction?.version === 'spw.onf.construction/1') {
      const head = current.args[0]
      if (!head || current.args.length !== construction.attachments.length + 1) {
        throw new Error('Invalid ONF construction: head/attachment arity mismatch')
      }
      omissions.push({
        path,
        source: copySpan(construction.source),
        attachments: construction.attachments.map(({ kind, source }) => ({ kind, source: copySpan(source) })),
        reason: 'postfix-attachments-not-evaluated',
      })
      return project(head, [...path, 0])
    }
    const perspective = current.frames.perspective
    if (current.sigil === '@' && perspective?.version === 'spw.onf.perspective/1') {
      if (current.args.length !== perspective.attachments.length + 1 || typeof current.frames.observer !== 'string') {
        throw new Error('Invalid ONF perspective: observer or slots missing')
      }
      const context = perspective.attachments.filter(slot => slot.kind !== 'body')
      if (context.length) omissions.push({
        path,
        source: copySpan(perspective.source),
        attachments: context.map(({ kind, source }) => ({ kind, source: copySpan(source) })),
        reason: 'perspective-context-not-evaluated',
      })
      const body = perspective.attachments.findIndex(slot => slot.kind === 'body') + 1
      return {
        sigil: '@',
        args: body ? [project(current.args[body]!, [...path, body])] : [],
        frames: {
          reg: 'observe',
          value: current.frames.observer,
          ...(current.frames.label ? { label: current.frames.label } : {}),
          ...(current.frames.couplingMode ? { couplingMode: current.frames.couplingMode } : {}),
          ...(Array.isArray(current.frames.valence) && current.frames.valence.length
            ? { valence: current.frames.valence }
            : {}),
        },
      }
    }
    const args = current.args.map((arg, index) => project(arg, [...path, index]))
    return args.every((arg, index) => arg === current.args[index]) ? current : { ...current, args }
  }
  return { node: project(node, []), receipt: { profile: 'spw.onf.value/1', omissions } }
}
