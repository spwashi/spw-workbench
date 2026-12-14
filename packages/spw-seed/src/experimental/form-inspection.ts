/** Opt-in structural reading and portable ONF quotation. Neither runtime dispatch nor a register bank is involved. */
import { parse } from '../parser'
import { observeNormalization, type ONFNode } from '../normalize'
import { projectONFForValue } from '../normalize-construction'
import type { ASTNode, BodyNode, ExpressionNode, IdentifierNode, OperationNode, ScopeNode, SlotAttachmentKind, Span } from '../types'

export type WordRole = 'label' | 'subject' | 'identifier'
export type FormWord = { text: string; role: WordRole; span: Span }

export interface FormBinding {
  path: number[]
  sigil: string
  span: Span
  word?: FormWord
}

export type FormInspection =
  | { status: 'incomplete' | 'unmapped' | 'invalid-selector' }
  | Ambiguity
  | {
      status: 'read' | 'missing'
      quoted: boolean
      form: ONFNode
      source: Span
      bindings: FormBinding[]
      selection?: { path: string; value?: unknown; span?: Span }
      projection: ReturnType<typeof projectONFForValue>['receipt']
    }

const BOUND_OF_ROLE: Readonly<Record<string, SlotAttachmentKind>> = Object.freeze({
  mode: 'frame',
  frame: 'frame',
  body: 'body',
  scene: 'scope',
  scope: 'scope',
  concept: 'capsule',
  capsule: 'capsule',
})

const LINGUISTIC_SLOT_ALIAS: Readonly<Record<SlotAttachmentKind, string>> = Object.freeze({
  frame: 'mode',
  body: 'body',
  scope: 'scene',
  capsule: 'concept',
})

function singleOperation(expr: ExpressionNode): OperationNode | undefined {
  const head = expr.terms[0]
  if (expr.terms.length !== 1 || expr.modifiers || expr.slotOrder?.length) return
  if (head?.type === 'Operation') return head
}

function headOperation(expr: ExpressionNode): OperationNode | undefined {
  const head = expr.terms.length === 1 ? expr.terms[0] : undefined
  return head?.type === 'Operation' ? head : undefined
}

/** Only plain framed prefixes participate. A decorated surface keeps its ordinary form. */
function selector(op: OperationNode | undefined, sigil: string, open = false): string | undefined {
  if (!op || op.operator.value !== sigil || op.position === 'postfix' || op.operatorLabel
    || op.modifiers || op.subject || op.scope || op.capsule || op.linePayload
    || Boolean(op.body) === open || op.frame?.content.length !== 1) return
  const param = op.frame.content[0]
  if (param?.type !== 'Parameter') return
  if (param.name && (sigil !== '.' || param.name.value !== 'path')) return
  const value = param.value
  if (value.type === 'Expression' && value.terms.length === 1 && !value.slotOrder?.length && !value.modifiers) {
    const term = value.terms[0]
    if (term?.type === 'Identifier') return term.token.value
  }
  if (sigil === '.' && value.type === 'Literal' && ['STRING', 'PHRASE'].includes(value.token.type)) {
    return value.token.value.replace(/^(["'`])([\s\S]*)\1$/, '$2')
  }
}

/** A connector tree associates to the left. This is a view of the original
 * terms, never reparsed text, so selected roles retain their source offsets. */
function portion(expr: ExpressionNode, start: number, end: number): ExpressionNode {
  const terms = expr.terms.slice(start, end)
  return {
    type: 'Expression', terms, connectors: expr.connectors.slice(start, end - 1),
    span: { start: terms[0]!.span.start, end: terms.at(-1)!.span.end },
    ...(start === 0 && expr.modifiers ? { modifiers: expr.modifiers } : {}),
  }
}

/** Recognize only a final quotation and optional projection. Earlier stages
 * remain inside the quotation, even if they would write when executed. */
function pipedQuery(expr: ExpressionNode) {
  if (!expr.connectors.length || expr.connectors.length !== expr.terms.length - 1 || expr.slotOrder?.length) return
  let index = expr.terms.length - 1
  if (expr.connectors[index - 1]?.value !== '->') return
  const last = expr.terms[index]!
  const dot = last.type === 'Operation' && last.operator.value === '.' && !last.body ? last : undefined
  if (dot) index--
  const quote = expr.terms[index]
  if (quote?.type !== 'Operation') return
  const open = index > 0
  if (open && expr.connectors[index - 1]?.value !== '->') return
  if (selector(quote, '$', open) !== 'form') return
  const roots = open ? [portion(expr, 0, index)] : quote.body!.sequence.expressions
  const path = dot && selector(dot, '.', true)
  return { roots, path, invalid: dot && (!path || path.split('.').some(part => !part)) }
}

/** Follow an unambiguous word through one mark or a glued chain of marks (`?remember`, `remember?`, `~!remember`, `remember~!`). */
function wordOf(node: ASTNode): FormWord | undefined {
  if (node.type === 'Identifier') {
    const { token } = node as IdentifierNode
    return { text: token.value, role: 'identifier', span: token.span }
  }
  if (node.type !== 'Operation') return
  const { operatorLabel, subject } = node as OperationNode
  if (operatorLabel) return { text: operatorLabel.value, role: 'label', span: operatorLabel.span }
  if (subject?.type === 'Identifier') {
    return { text: subject.token.value, role: 'subject', span: subject.token.span }
  }
  if (subject?.type === 'Operation') {
    const inner = wordOf(subject)
    return inner ? { text: inner.text, role: 'subject', span: inner.span } : undefined
  }
}

type Selection = { path: string; value: unknown; span?: Span }
type Ambiguity = { status: 'ambiguous'; roots: Span[] }

function ambiguous(roots: ExpressionNode[]): Ambiguity {
  return { status: 'ambiguous', roots: roots.map(root => root.span) }
}

// A prefix condition occupies the subject position in the parser.
function scene(op?: OperationNode): ScopeNode | undefined {
  return op?.scope ?? (op?.subject?.type === 'Scope' ? op.subject : undefined)
}

/**
 * Follow written linguistic roles before consulting the implementation fields of ONF.
 * Accepts both canonical reader slot names (`word`, `mark`, `fixity`, `mode`, `body`, `scene`, `concept`)
 * and structural AST aliases (`name`, `operator`, `frame`, `body`, `scope`, `capsule`), plus `subject` chain descent.
 */
function roleSelection(source: string, expression: ExpressionNode, path: string): Selection | Ambiguity | undefined {
  const parts = path.split('.')
  let expr: ExpressionNode | undefined = expression
  let term: ASTNode | undefined = expr.terms.length === 1 ? expr.terms[0] : undefined

  for (const part of parts.slice(0, -1)) {
    if ((part === 'left' || part === 'right') && expr?.connectors.length) {
      if (expr.connectors.length !== expr.terms.length - 1) return
      const last: number = expr.terms.length - 1
      expr = part === 'left' ? portion(expr, 0, last) : portion(expr, last, last + 1)
      term = expr.terms.length === 1 ? expr.terms[0] : undefined
      continue
    }
    if (part === 'body' || part === 'scope' || part === 'scene') {
      const bound: 'body' | 'scope' = part === 'body' ? 'body' : 'scope'
      const currentOp: OperationNode | undefined = term?.type === 'Operation'
        ? (term as OperationNode)
        : (expr ? headOperation(expr) : undefined)
      const slot: BodyNode | ScopeNode | undefined = expr?.[bound] ?? (bound === 'scope' ? scene(currentOp) : currentOp?.body)
      if (!slot) return
      const roots: ExpressionNode[] = slot.sequence.expressions
      if (roots.length !== 1) return ambiguous(roots)
      const nextExpr = roots[0]!
      expr = nextExpr
      term = nextExpr.terms.length === 1 ? nextExpr.terms[0] : undefined
      continue
    }
    if (part === 'subject') {
      const op = term?.type === 'Operation' ? term as OperationNode : undefined
      if (!op?.subject || op.subject.type === 'Scope') return
      term = op.subject
      expr = undefined
      continue
    }
    return
  }

  const op = term?.type === 'Operation' ? term as OperationNode : undefined
  const written = (span?: Span): Selection | undefined => span && ({
    path, span, value: source.slice(span.start.offset, span.end.offset),
  })
  const role = parts.at(-1)!
  const connector = expr?.connectors.at(-1)
  if (connector) {
    if (role === 'mark' || role === 'operator') return written(connector.span)
    if (role === 'fixity') return { path, value: 'infix', span: connector.span }
    if (expr && expr.connectors.length === expr.terms.length - 1 && (role === 'left' || role === 'right')) {
      const last = expr.terms.length - 1
      return written((role === 'left' ? portion(expr, 0, last) : portion(expr, last, last + 1)).span)
    }
  }
  if (role in BOUND_OF_ROLE) {
    const bound = BOUND_OF_ROLE[role]!
    return written((expr?.[bound] ?? (bound === 'scope' ? scene(op) : op?.[bound]))?.span)
  }
  switch (role) {
    case 'word':
    case 'name': return written(term?.type === 'Literal' ? term.span : term && wordOf(term)?.span)
    case 'label': return written(op?.operatorLabel?.span)
    case 'observer':
    case 'left': return written(op?.observer?.token.span)
    case 'mark':
    case 'operator': return written(op?.operator.span)
    case 'fixity': return op ? {
      path,
      value: op.observer ? 'bond' : (op.position === 'postfix' ? 'postfix' : 'prefix'),
      span: op.operator.span,
    } : undefined
    case 'charge':
    case 'valence': return written((expr?.modifiers ?? op?.modifiers)?.span)
    case 'subject': return op?.subject?.type === 'Scope' ? undefined : written(op?.subject?.span)
  }
}

/** A path can only descend into fields the form actually owns. */
function follow(root: ONFNode, path: string, origins: Map<ONFNode, ASTNode>) {
  let value: unknown = root
  let origin = origins.get(root)
  for (const part of path.split('.')) {
    if (value === null || typeof value !== 'object' || !Object.prototype.hasOwnProperty.call(value, part)) return
    if (Array.isArray(value) && !/^(0|[1-9]\d*)$/.test(part)) return
    value = (value as Record<string, unknown>)[part]
    const next = origins.get(value as ONFNode)
    if (next) origin = next
  }
  if (value === undefined) return
  if (origin?.type === 'Operation' && path.endsWith('frames.observer')) {
    const observer = (origin as OperationNode).observer
    if (observer) return { path, value, span: observer.token.span }
  }
  const word = origin && wordOf(origin)
  const span = word && (path.endsWith('frames.label') || path.endsWith('frames.value')) && word.text === value
    ? word.span : origin?.span
  return { path, value, span }
}

/**
 * Convert an unprojected ONFNode into a JSON-serializable quoted form record so runtime
 * `$[form]{…}` evaluation and `.` property access (`interpretSeed`) agree with `inspectForm`.
 */
export function quoteFormONF(node: ONFNode): Record<string, unknown> {
  return { quotation: 'spw.form/1', ...renderForm(node) }
}

function renderForm(node: ONFNode): Record<string, unknown> {
  // Keep args structural. Recursively rendering both args and the linguistic
  // role doubles the serialized tree at every mark in a chain.
  function plainFrames(frames: ONFNode['frames']): Record<string, unknown> {
    const out: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(frames)) {
      if (item !== undefined) out[key] = item
    }
    return out
  }

  function extractWord(current: ONFNode): string | undefined {
    const construction = current.frames.construction
    if (current.frames.reg === 'construction' && construction?.version === 'spw.onf.construction/1') {
      return current.args[0] ? extractWord(current.args[0]) : undefined
    }
    if (current.sigil === '_') {
      return (current.frames.reg === 'id' || current.frames.reg === 'literal' || current.frames.reg === 'phrase')
        && typeof current.frames.value === 'string'
        ? current.frames.value
        : undefined
    }
    if (typeof current.frames.label === 'string') return current.frames.label
    if (current.frames.perspective) return undefined
    if (current.args.length > 0 && current.args[0]) {
      const coupling = current.args[0].frames.coupling as { form?: string; kind?: string } | undefined
      if (coupling?.form === 'boundary') return undefined
      return extractWord(current.args[0])
    }
    return undefined
  }

  function renderBoundaryText(slotNode: ONFNode, kind: SlotAttachmentKind): string {
    const openClose: Record<SlotAttachmentKind, [string, string]> = {
      frame: ['[', ']'],
      body: ['{', '}'],
      scope: ['(', ')'],
      capsule: ['<', '>'],
    }
    if (kind === 'scope' && typeof slotNode.frames.raw === 'string') return slotNode.frames.raw
    const [open, close] = openClose[kind]
    if (kind === 'capsule' && typeof slotNode.frames.channel === 'string') {
      return `${open}${slotNode.frames.channel}${close}`
    }
    const inner = slotNode.args
      .map(arg => {
        if (arg.frames.reg === 'parameter') {
          const val = arg.args[0] ? extractWord(arg.args[0]) ?? '' : ''
          return typeof arg.frames.name === 'string' ? `${arg.frames.name}: ${val}` : val
        }
        return extractWord(arg) ?? arg.sigil
      })
      .filter(Boolean)
      .join(', ')
    return `${open}${inner}${close}`
  }

  function quoteInterior(bodyNode: ONFNode): Record<string, unknown> {
    if (bodyNode.args.length === 1 && bodyNode.args[0]) {
      return quoteFormONF(bodyNode.args[0])
    }
    return {
      sigil: bodyNode.sigil,
      reg: bodyNode.frames.reg,
      ambiguous: bodyNode.args.length > 1,
      items: bodyNode.args.map(arg => quoteFormONF(arg)),
      args: bodyNode.args,
      frames: plainFrames(bodyNode.frames),
    }
  }

  if ((node.frames.reg === 'conn' || node.frames.reg === 'proj') && node.args.length === 2) {
    return {
      sigil: node.sigil, reg: node.frames.reg, mark: node.sigil, operator: node.sigil, fixity: 'infix',
      left: quoteFormONF(node.args[0]!), right: quoteFormONF(node.args[1]!),
      args: node.args, frames: plainFrames(node.frames),
    }
  }

  const construction = node.frames.construction
  if (node.frames.reg === 'construction' && construction?.version === 'spw.onf.construction/1' && node.args[0]) {
    const headRecord = quoteFormONF(node.args[0])
    const slots: Record<string, unknown> = {}
    construction.attachments.forEach((att, idx) => {
      const slotNode = node.args[idx + 1]
      if (!slotNode) return
      const val = att.kind === 'body' ? quoteInterior(slotNode) : renderBoundaryText(slotNode, att.kind)
      if (att.kind === 'scope') slots.sceneForm = quoteInterior(slotNode)
      slots[att.kind] = val
      slots[LINGUISTIC_SLOT_ALIAS[att.kind]] = val
    })
    return {
      ...headRecord,
      ...slots,
      ...(Array.isArray(node.frames.valence) ? { valence: node.frames.valence, charge: node.frames.valence.join('.') } : {}),
      args: node.args,
      frames: plainFrames(node.frames),
    }
  }

  const perspective = node.frames.perspective
  if (node.sigil === '@' && perspective?.version === 'spw.onf.perspective/1') {
    const slots: Record<string, unknown> = {}
    perspective.attachments.forEach((att, idx) => {
      const slotNode = node.args[idx + 1]
      if (!slotNode) return
      const val = att.kind === 'body' ? quoteInterior(slotNode) : renderBoundaryText(slotNode, att.kind)
      if (att.kind === 'scope') slots.sceneForm = quoteInterior(slotNode)
      slots[att.kind] = val
      slots[LINGUISTIC_SLOT_ALIAS[att.kind]] = val
    })
    const label = typeof node.frames.label === 'string' ? node.frames.label : undefined
    return {
      sigil: '@',
      reg: 'perspective',
      mark: '@',
      operator: '@',
      fixity: 'bond',
      observer: node.frames.observer,
      left: node.frames.observer,
      ...(label ? { label, word: label, name: label } : {}),
      ...(Array.isArray(node.frames.valence) ? { valence: node.frames.valence, charge: node.frames.valence.join('.') } : {}),
      ...slots,
      args: node.args,
      frames: plainFrames(node.frames),
    }
  }

  if (node.sigil === '_' && node.frames.reg === 'sequence') {
    return {
      sigil: '_',
      reg: 'sequence',
      ambiguous: node.args.length > 1,
      items: node.args.map(arg => quoteFormONF(arg)),
      args: node.args,
      frames: plainFrames(node.frames),
    }
  }

  const word = extractWord(node)
  const isOp = node.sigil !== '_'
  const fixity = isOp ? (node.frames.fixity === 'postfix' ? 'postfix' : 'prefix') : undefined
  const label = typeof node.frames.label === 'string' ? node.frames.label : undefined
  const slots: Record<string, unknown> = {}

  if (isOp) {
    // Check body / scope / capsule arguments and frame metadata on operations.
    if (typeof node.frames.value === 'string') {
      const frameText = `[${node.frames.value}]`
      slots.frame = frameText
      slots.mode = frameText
    }
    let subjectNode: ONFNode | undefined
    for (const arg of node.args) {
      const coupling = arg.frames.coupling as { form?: string; kind?: string } | undefined
      if (coupling?.form === 'boundary' && coupling.kind === 'body') {
        slots.body = quoteInterior(arg)
      } else if (coupling?.form === 'boundary' && coupling.kind === 'scope') {
        const text = renderBoundaryText(arg, 'scope')
        slots.scope = text
        slots.scene = text
        slots.sceneForm = quoteInterior(arg)
      } else if (coupling?.form === 'boundary' && coupling.kind === 'capsule') {
        const text = renderBoundaryText(arg, 'capsule')
        slots.capsule = text
        slots.concept = text
      } else if (!subjectNode) {
        subjectNode = arg
      }
    }
    if (subjectNode) {
      const quotedSubject = quoteFormONF(subjectNode)
      // Expose scalar word for simple identifier subjects (`remember{rain}?` -> subject: 'remember')
      // and nested form record for chained operator subjects (`~!ba` -> subject.mark: '!').
      if (subjectNode.sigil === '_' && typeof quotedSubject.word === 'string') {
        slots.subject = quotedSubject.word
        slots.subjectForm = quotedSubject
      } else {
        slots.subject = quotedSubject
      }
    }
  }

  return {
    sigil: node.sigil,
    reg: node.frames.reg,
    ...(word ? { word, name: word } : {}),
    ...(isOp ? { mark: node.sigil, operator: node.sigil, fixity } : {}),
    ...(label ? { label } : {}),
    ...(Array.isArray(node.frames.valence) ? { valence: node.frames.valence, charge: node.frames.valence.join('.') } : {}),
    ...slots,
    args: node.args,
    frames: plainFrames(node.frames),
  }
}

/**
 * Read one expression as written, or use `$[form]{...}` to quote one level.
 * `.[word]` / `.[name]` follows a word across fixity and operator chains.
 * `.[label]` and `.[subject]` test specific prefix/postfix roles.
 */
export function inspectForm(source: string): FormInspection {
  const parsed = parse(source, { eventPolicy: 'none' })
  if (parsed.dialectPreprocessed) return { status: 'unmapped' }
  const sequence = parsed.ast?.expression
  if (!parsed.success || !parsed.completeness.complete || parsed.errors.length || sequence?.type !== 'Sequence') {
    return { status: 'incomplete' }
  }
  if (sequence.expressions.length !== 1) return ambiguous(sequence.expressions)
  let expr = sequence.expressions[0]!
  const pipeline = pipedQuery(expr)
  if (pipeline?.invalid) return { status: 'invalid-selector' }
  let op = singleOperation(expr)
  let path = pipeline?.path
  if (op?.operator.value === '.' && op.body) {
    const inner = op.body.sequence.expressions
    const quote = inner[0] && singleOperation(inner[0])
    if (selector(quote, '$') === 'form') {
      if (inner.length !== 1) return ambiguous(inner)
      path = selector(op, '.')
      if (!path || path.split('.').some(part => !part)) return { status: 'invalid-selector' }
      op = quote
    }
  }
  const quoted = !!pipeline || selector(op, '$') === 'form'
  if (quoted) {
    const inner = pipeline?.roots ?? op!.body!.sequence.expressions
    if (inner.length !== 1) return ambiguous(inner)
    expr = inner[0]!
  }

  const origins = new Map<ONFNode, ASTNode>()
  const form = observeNormalization(expr, (input, output) => {
    if (!origins.has(output)) origins.set(output, input)
  })
  const bindings: FormBinding[] = []
  function visit(node: ONFNode, at: number[]) {
    const origin = origins.get(node)
    if (origin && ['Operation', 'Reference', 'Identifier'].includes(origin.type)) {
      bindings.push({ path: at, sigil: node.sigil, span: origin.span, word: wordOf(origin) })
    }
    node.args.forEach((arg, index) => visit(arg, [...at, index]))
  }
  visit(form, [])
  const match = path ? roleSelection(source, expr, path) ?? follow(form, path, origins) : undefined
  if (match && 'roots' in match) return match
  return {
    status: path && !match ? 'missing' : 'read',
    quoted,
    source: expr.span,
    form,
    bindings,
    ...(path ? { selection: match || { path } } : {}),
    projection: projectONFForValue(form).receipt,
  }
}
