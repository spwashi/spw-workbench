/** Experimental reader operation. Offsets are half-open UTF-16 indexes in the exact source shown. */
import { parse } from '../parser'
import { walkAST } from '../instrumentation/audit'
import type { ASTNode, ExpressionNode, OperationNode } from '../types'

type Range = { readonly start: number; readonly end: number }
export type QuestionSelection = Range & { readonly source: string }

export interface QuestionView {
  readonly source: string
  readonly selection: Range
  readonly expression: Range
  /** Offset of the nearest enclosing question mark, if any. */
  readonly question: number | null
}

export type QuestionFold =
  | { status: 'ready'; before: QuestionView; after: QuestionView }
  | { status: 'ambiguous'; choices: QuestionSelection[] }
  | { status: 'stale' | 'unmapped' | 'incomplete' | 'no-match' | 'invalid-fold' }

function isExpression(node: ASTNode): node is ExpressionNode {
  return node.type === 'Expression'
}

function isQuestion(node: ASTNode): node is OperationNode {
  return node.type === 'Operation' && (node as OperationNode).operator.value === '?'
}

function locate(source: string, target: string | Range) {
  const parsed = parse(source, { eventPolicy: 'none' })
  if (parsed.dialectPreprocessed) return 'unmapped'
  if (!parsed.ast || !parsed.completeness.complete || parsed.errors.length) return 'incomplete'

  // Expression spans can include the following comment and newline. Keep both outside the fold.
  const ends = new Map<number, number>()
  let last = 0
  for (const token of parsed.tokens) {
    if (token.type !== 'COMMENT' && token.type !== 'WHITESPACE' && token.type !== 'EOF') {
      last = token.span.end.offset
    }
    ends.set(token.span.end.offset, last)
  }

  const hits: QuestionView[] = []
  walkAST(parsed.ast, (node, ancestors) => {
    if (!isExpression(node) || node.terms.length !== 1) return
    const head = node.terms[0]
    if (head?.type !== 'Identifier') return
    const start = node.span.start.offset
    const end = ends.get(node.span.end.offset)
    if (!end || end <= start || head.span.start.offset !== start) return
    const matches = (stop: number) => typeof target === 'string'
      ? stop - start === target.length && source.startsWith(target, start)
      : start === target.start && stop === target.end
    const wordEnd = head.span.end.offset
    const selected = matches(end) ? end : matches(wordEnd) ? wordEnd : undefined
    if (selected === undefined) return
    const question = [...ancestors].reverse().find(isQuestion)
    hits.push({
      source,
      selection: { start, end: selected },
      expression: { start, end },
      question: question?.operator.span.start.offset ?? null,
    })
  })
  return hits
}

/** Select one noun or its head word. Text search never picks between identical occurrences. */
export function previewQuestionFold(source: string, target: QuestionSelection | string): QuestionFold {
  if (typeof target !== 'string' && target.source !== source) return { status: 'stale' }
  const hits = locate(source, target)
  if (typeof hits === 'string') return { status: hits }
  if (!hits.length) return { status: 'no-match' }
  if (hits.length > 1) {
    return { status: 'ambiguous', choices: hits.map(hit => ({ source, ...hit.selection })) }
  }

  const before = hits[0]!
  const { start, end } = before.expression
  const candidate = source.slice(0, start) + '?{' + source.slice(start, end) + '}' + source.slice(end)
  const checked = locate(candidate, { start: start + 2, end: before.selection.end + 2 })
  if (typeof checked === 'string' || checked.length !== 1) return { status: 'invalid-fold' }
  const after = checked[0]!
  if (after.question !== start || after.expression.end !== end + 2) return { status: 'invalid-fold' }
  return { status: 'ready', before, after }
}

/** Return a replacement snapshot only while the host still has the expected text. */
export function applyQuestionFold(
  current: string,
  fold: Extract<QuestionFold, { status: 'ready' }>,
  direction: 'apply' | 'undo' = 'apply',
): QuestionView | null {
  const { before, after } = fold
  if (direction === 'undo') return current === after.source ? before : null
  return current === before.source ? after : null
}
