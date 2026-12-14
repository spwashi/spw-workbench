import { current, named, peek, skipWhitespace, type Parser, type TokenStream } from '../combinators'
import type { OperationNode, SlotAttachmentKind, Token } from '../types'
import { bodyNode, capsuleNode, frameNode, scopeNode } from './containers'
import { identifierNode } from './literals'
import { identifier, operator } from './tokens'

function slot(token: Token | undefined): SlotAttachmentKind | undefined {
  if (token?.type === 'CAPSULE_OPEN') return 'capsule'
  if (token?.type !== 'CONTAINER_OPEN') return
  switch (token.value) {
    case '[': return 'frame'
    case '{': return 'body'
    case '(': return 'scope'
  }
}

/** A tight slot commits the reading. Bare name@ref and separated @refs stay independent. */
export function startsPerspective(stream: TokenStream): boolean {
  const left = current(stream)
  const mark = peek(stream, 1)
  if (left.type !== 'IDENTIFIER' || mark?.type !== 'OPERATOR' || mark.value !== '@'
    || left.span.end.offset !== mark.span.start.offset) return false
  const next = peek(stream, 2)
  if (!next || next.span.start.offset !== mark.span.end.offset) return false
  if (next.type !== 'IDENTIFIER') return !!slot(next)
  const opener = peek(stream, 3)
  return opener?.span.start.offset === next.span.end.offset && !!slot(opener)
}

export const perspectiveNode: Parser<OperationNode> = named<OperationNode>('perspective',
  function* (stream, depth) {
    const left = yield* identifierNode(stream, depth + 1)
    if (!left.success) return { success: false, consumed: 0, error: left.error }
    const mark = yield* operator(stream, depth + 1)
    if (!mark.success) return { success: false, consumed: 0, error: mark.error }
    let consumed = left.consumed + mark.consumed
    const observer = left.value!
    const order: SlotAttachmentKind[] = []
    const node: OperationNode = {
      type: 'Operation', observer, operator: mark.value! as Token<'OPERATOR'>, slotOrder: order,
      span: { start: observer.span.start, end: mark.value!.span.end },
    }
    if (current(stream).type === 'IDENTIFIER') {
      const label = yield* identifier(stream, depth + 1)
      if (!label.success) return { success: false, consumed: 0, error: label.error }
      node.operatorLabel = label.value!
      node.coupling = label.value!.value.startsWith('_') ? 'intrinsic' : 'referential'
      node.span.end = label.value!.span.end
      consumed += label.consumed
    }

    // Read each slot at most once on the closing line; rewind trivia when stopping.
    while (order.length < 4) {
      const saved = stream.position
      skipWhitespace(stream)
      const kind = slot(current(stream))
      if (!kind || node[kind] || current(stream).span.start.line !== node.span.end.line) {
        stream.position = saved
        break
      }
      const parser = { frame: frameNode, body: bodyNode, scope: scopeNode, capsule: capsuleNode }[kind]
      const result = yield* parser(stream, depth + 1)
      if (!result.success) return { success: false, consumed: 0, error: result.error }
      const child = result.value!
      switch (child.type) {
        case 'Frame': node.frame = child; break
        case 'Body': node.body = child; break
        case 'Scope': node.scope = child; break
        case 'Capsule': node.capsule = child; break
      }
      order.push(kind)
      node.span.end = child.span.end
      consumed += result.consumed
    }
    return { success: true, value: node, consumed }
  }
)
