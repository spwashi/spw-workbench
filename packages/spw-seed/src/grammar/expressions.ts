/**
 * Expression, Operation, Term, and Sequence Parsers
 *
 * Core grammar rules for Spw expressions.
 */

import type {
  Token,
  TokenType,
  ParseEvent,
  ErrorEventData,
  ExpressionNode,
  SlotAttachmentKind,
  BindingNode,
  OperationNode,
  SequenceNode,
  FrameNode,
  BodyNode,
  ScopeNode,
  ProseChunkNode,
  IdentifierNode,
  ModifierChainNode,
  TermNode,
  CapsuleNode,
} from '../types'
import {
  type Parser,
  type TokenStream,
  getPosition,
  current,
  peek,
  readStop,
  advance,
  skipWhitespace,
  literal,
  choice,
  lazy,
  named,
} from '../combinators'
import { operator, connector, colon, identifier } from './tokens'
import { referenceNode, annotationNode, appositionNode, particleNode, pathRefNode } from './references'
import { modifierChain } from './modifiers'
import { frameNode, bodyNode, scopeNode, capsuleNode, streamNode, nrangeNode } from './containers'
import { literalNode, identifierNode } from './literals'
import { wildcardNode, spreadNode } from './patterns'
import { perspectiveNode, startsPerspective } from './perspective'
import { matchNode } from './match'
import { bulletNode, streamEntryNode } from './bullets'
import { blockScalarNode } from './block-scalar'
import { proseTextRunNode } from './prose'

// matchNode — extracted to ./match.ts
export { matchNode } from './match'

const INLINE_PAYLOAD_OPERATORS = new Set(['#', '?'])
const INLINE_PAYLOAD_PUNCT = new Set(['.', '#', '?', '!'])
/** Marks that bond to what follows them: a glued `a~b` reads as `a` then `~b`, never as one joined term, and a join mark never takes a bracket as its slot. */
const JOIN_MARKS = new Set(['~', '^', '&', '@'])

/**
 * Brackets that, written against a postfix mark, become that mark's slot.
 * The set holds each opener's value; a head's own slots are named the same way.
 */
const MARK_SLOT_OPENS = new Set(['[', '{', '('])

/** Tokens that claim the right port of an operator glued immediately before them. */
const RIGHT_PORT_TOKENS = new Set<TokenType>([
  'MODIFIER',
  'SPREAD',
  'CONTAINER_OPEN',
  'STREAM_OPEN',
  'NRANGE_OPEN',
  'CAPSULE_OPEN',
  'IDENTIFIER',
  'PHRASE',
  'HOLE',
  'STRING',
  'NUMBER',
  'BOOLEAN',
  'REFERENCE',
  'ANNOTATION',
  'APPOSITION',
  'PARTICLE',
])

/**
 * Only a completed operand can take a postfix mark. A bare prefix mark with no
 * label, modifier, subject, bound, or payload (`~` in `~!ba`, `$` in `$#tag`)
 * still owes its right port and never takes a postfix mark.
 */
function canTakePostfixMark(term: TermNode): boolean {
  if (term.type !== 'Operation') return true
  return Boolean(
    term.position === 'postfix'
    || term.subject
    || term.operatorLabel
    || term.modifiers
    || term.frame
    || term.body
    || term.linePayload,
  )
}

/**
 * Count how many glued operator tokens starting at `stream.position` bind
 * postfix to `headTerm`. Checks adjacency against the last non-trivia token
 * actually consumed by `headTerm` (never whitespace-advanced `getPosition`).
 */
function countPostfixMarks(
  stream: TokenStream,
  headTerm: TermNode,
  headStartIndex: number,
  headSlots: ReadonlySet<string> = new Set(),
): number {
  if (!canTakePostfixMark(headTerm)) return 0

  let lastIdx = stream.position - 1
  while (
    lastIdx >= headStartIndex
    && (stream.tokens[lastIdx]?.type === 'WHITESPACE' || stream.tokens[lastIdx]?.type === 'COMMENT')
  ) {
    lastIdx--
  }
  const lastHeadTok = lastIdx >= headStartIndex ? stream.tokens[lastIdx] : undefined
  if (!lastHeadTok) return 0

  let count = 0
  let edge = lastHeadTok.span.end.offset
  while (true) {
    const tok = peek(stream, count)
    if (!tok || tok.type !== 'OPERATOR' || tok.span.start.offset !== edge) break
    if (tok.value === '<>') break
    edge = tok.span.end.offset
    count++
  }
  if (count === 0) return 0

  const tail = peek(stream, count)
  // A bracket written against a mark belongs to it, not to a new root:
  // `x%[count]`, `x#[a, b]`, `x.{role}` read as one thing, the mark acting
  // after the head and the bracket as its slot.
  // Only a single mark takes the bracket: with more (`may_change=#[a, b]`)
  // the last mark still acts on the bracket as its own value. A join mark
  // (`~ ^ & @`) still goes to the right, as below. The mark's slot
  // sits beside the slots written on its head, so a bracket of a kind the
  // head already holds (`x[a]%[b]`) is left to read as before.
  if (
    count === 1 && tail && tail.span.start.offset === edge && tail.type === 'CONTAINER_OPEN'
    && MARK_SLOT_OPENS.has(tail.value) && !headSlots.has(tail.value)
    && !JOIN_MARKS.has(peek(stream, 0)!.value)
  ) {
    return count
  }
  if (tail && tail.span.start.offset === edge && RIGHT_PORT_TOKENS.has(tail.type)) {
    const lastOp = peek(stream, count - 1)!
    return JOIN_MARKS.has(lastOp.value) ? count - 1 : 0
  }
  return count
}
const LOW_CONTEXT_PATH_SUGAR_ERROR =
  'Unquoted local path references are high-context sugar. Use ~"..." or parse with contextMode: "high".'

/**
 * True when `?` or `#` carries a name written against it that closes directly
 * into a frame or body: `?"probes"[`, `#<notes>{`. Anything else stays payload.
 */
function nameLeadsContainer(stream: TokenStream, op: Token): boolean {
  const first = current(stream)
  if (first.span.start.offset !== op.span.end.offset) return false

  let last = first
  let offset = 0
  if (first.type === 'CAPSULE_OPEN') {
    let open = 0
    for (;; offset++) {
      const token = peek(stream, offset)
      if (!token || token.type === 'EOF' || token.span.start.line !== first.span.start.line) return false
      if (token.type === 'CAPSULE_OPEN') open++
      if (token.type === 'CAPSULE_CLOSE' && --open === 0) {
        last = token
        break
      }
    }
  } else if (first.type !== 'STRING') {
    return false
  }

  const next = peek(stream, offset + 1)
  return next?.type === 'CONTAINER_OPEN'
    && (next.value === '[' || next.value === '{')
    && next.span.start.offset === last.span.end.offset
}

function isBarePathStartToken(token: Token, next?: Token): boolean {
  if (token.type === 'OPERATOR' && token.value === '.') {
    return Boolean(next && next.type === 'CONNECTOR' && next.value === '/' && token.span.end.offset === next.span.start.offset)
  }
  if (token.type === 'CONNECTOR' && (token.value === '..' || token.value === '/')) return true
  return false
}

/**
 * Line the last consumed significant token ended on.
 *
 * Read from the token stream rather than the preceding AST node: a node's span
 * can already extend past the newline (a bullet collects to end of line and
 * stops with the cursor on the next line's first token), which would make a
 * same-line test agree with itself.
 */
function lastSignificantLine(stream: TokenStream): number | undefined {
  for (let i = stream.position - 1; i >= 0; i--) {
    const tok = stream.tokens[i]!
    if (tok.type === 'WHITESPACE' || tok.type === 'COMMENT') continue
    return tok.span.end.line
  }
  return undefined
}

/**
 * True when nothing but whitespace precedes the operator on its line.
 *
 * Spw culture puts prose in `#` header lines (see lexer/matchers/comments.ts —
 * `//` is the only lexed comment). A header line is prose to end of line, so it
 * must not be chopped at the first operator the way an inline `x #note` is.
 */
function startsItsLine(stream: TokenStream, opIndex: number): boolean {
  for (let i = opIndex - 1; i >= 0; i--) {
    const tok = stream.tokens[i]!
    if (tok.type !== 'WHITESPACE') return false
    if (tok.value.includes('\n')) return true
  }
  return true
}

/**
 * @param openDepth brackets opened *within* the payload so far. A close bracket
 *   at depth 0 belongs to an enclosing bound and must end the payload; one at
 *   depth > 0 closes a pair the payload itself opened (`# Phase 1 (?~): …`).
 * @param headerLine payload owns the rest of its line, so only an unmatched
 *   close bracket may end it early — it still may not escape its own bound.
 */
function shouldStopLinePayload(
  token: Token,
  previous?: Token,
  openDepth = 0,
  headerLine = false,
): boolean {
  if (token.type === 'CONTAINER_CLOSE' && openDepth === 0) return true
  if (headerLine) return false
  if (token.type === 'COMMENT') return true
  if (token.type === 'CONNECTOR') return true
  if (token.type === 'CAPSULE_OPEN' || token.type === 'CAPSULE_CLOSE') return true
  if (token.type === 'STREAM_OPEN' || token.type === 'STREAM_CLOSE') return true
  if (token.type === 'NRANGE_OPEN' || token.type === 'NRANGE_CLOSE') return true
  // An inline payload may not swallow a separator that joins sibling steps —
  // but only at its own level, so `#note (a, b)` keeps its parenthetical.
  if ((token.type === 'COMMA' || token.type === 'ARROW') && openDepth === 0) return true
  if (token.type === 'WHITESPACE' && token.value.includes('\n')) return true
  if (token.type === 'OPERATOR') {
    const prevWasWhitespace = !previous || previous.type === 'WHITESPACE'
    const isPunctuation = INLINE_PAYLOAD_PUNCT.has(token.value)
    return prevWasWhitespace || !isPunctuation
  }
  return false
}

function readLinePayload(
  stream: TokenStream,
  opToken: Token,
  headerLine = false,
): { node?: ProseChunkNode; consumed: number } {
  const opLine = opToken.span.start.line
  const collected: Token[] = []
  let consumed = 0
  let prev: Token | undefined
  let openDepth = 0

  while (true) {
    const token = current(stream)
    if (token.type === 'EOF') break
    if (token.span.start.line !== opLine) break
    if (shouldStopLinePayload(token, prev, openDepth, headerLine)) break
    if (token.type === 'CONTAINER_OPEN') openDepth++
    else if (token.type === 'CONTAINER_CLOSE') openDepth--
    collected.push(token)
    prev = token
    advance(stream)
    consumed++
  }

  let startIndex = 0
  while (startIndex < collected.length && collected[startIndex].type === 'WHITESPACE') startIndex++
  let endIndex = collected.length - 1
  while (endIndex >= startIndex && collected[endIndex].type === 'WHITESPACE') endIndex--

  if (startIndex > endIndex) {
    return { consumed }
  }

  const text = collected.slice(startIndex, endIndex + 1).map((t) => t.value).join('')
  const node: ProseChunkNode = {
    type: 'ProseChunk',
    span: {
      start: collected[startIndex].span.start,
      end: collected[endIndex].span.end,
    },
    text,
  }
  return { node, consumed }
}

// Forward declarations for recursive grammar
export const expressionNode: Parser<ExpressionNode> = lazy(() => expressionImpl)
export const sequenceNode: Parser<SequenceNode> = lazy(() => sequenceImpl)

/**
 * Operation: modifier_chain? operator frame? body?
 */
export const operationNode: Parser<OperationNode> = named('operation',
  function* operationParser(stream, depth) {
    const startPos = getPosition(stream)
    let consumed = 0
    let modifiers: ModifierChainNode | undefined
    let operatorLabel: Token<'IDENTIFIER'> | undefined

    skipWhitespace(stream)

    // Optional modifier chain (before operator) - legacy/alternate form: boon!["x"]
    if (current(stream).type === 'MODIFIER') {
      const modGen = modifierChain(stream, depth + 1)
      let modStep = modGen.next()
      while (!modStep.done) {
        yield modStep.value
        modStep = modGen.next()
      }

      if (modStep.value.success) {
        modifiers = modStep.value.value
        consumed += modStep.value.consumed
      }
    }

    // Required operator
    skipWhitespace(stream)
    const opIndex = stream.position
    const opGen = operator(stream, depth + 1)
    let opStep = opGen.next()
    while (!opStep.done) {
      yield opStep.value
      opStep = opGen.next()
    }

    if (!opStep.value.success) {
      return { success: false, consumed: 0, error: opStep.value.error }
    }

    const operatorToken = opStep.value.value!
    consumed += opStep.value.consumed

    // In low-context mode, `~` followed by ./, ../, or /... is reserved for quoted path refs only.
    // Prevent treating this form as a generic operation chain, while letting `~.name` / `~.[x]` chain.
    skipWhitespace(stream)
    if (
      operatorToken.value === '~'
      && stream.contextMode === 'low'
      && isBarePathStartToken(current(stream), peek(stream, 1))
    ) {
      return {
        success: false,
        consumed: 0,
        error: {
          message: LOW_CONTEXT_PATH_SUGAR_ERROR,
          expected: ['string'],
          found: current(stream).type,
          recoverable: false,
        },
      }
    }

    // Optional operator label (strict adjacency required: !label, not ! label)
    // Note: lexeme() skips trailing whitespace, so we must check token positions.
    const isAdjacent = (
      operatorToken.span.end.offset === current(stream).span.start.offset ||
      operatorToken.span.end.line === current(stream).span.start.line &&
      operatorToken.span.end.column === current(stream).span.start.column
    )

    if (isAdjacent && current(stream).type === 'IDENTIFIER') {
      const labelGen = identifier(stream, depth + 1)
      let labelStep = labelGen.next()
      while (!labelStep.done) {
        yield labelStep.value
        labelStep = labelGen.next()
      }

      if (labelStep.value.success) {
        operatorLabel = labelStep.value.value! as Token<'IDENTIFIER'>
        consumed += labelStep.value.consumed
      }
    }

    // Optional modifier chain (after operator) - canonical form: !boon["x"]
    skipWhitespace(stream)
    if (
      !modifiers
      && current(stream).type === 'MODIFIER'
      && current(stream).span.start.line === operatorToken.span.end.line
    ) {
      const modGen = modifierChain(stream, depth + 1)
      let modStep = modGen.next()
      while (!modStep.done) {
        yield modStep.value
        modStep = modGen.next()
      }

      if (modStep.value.success) {
        modifiers = modStep.value.value
        consumed += modStep.value.consumed
      }
    }

    // Fallback: allow identifier chain as modifier (e.g. ^name["x"])
    skipWhitespace(stream)
    const beforeModName = stream.position
    const consumedBeforeModName = consumed
    if (
      !modifiers
      && current(stream).type === 'IDENTIFIER'
      && !current(stream).value.startsWith('_')
      && current(stream).span.start.line === operatorToken.span.end.line
    ) {
      const idGen = identifier(stream, depth + 1)
      let idStep = idGen.next()
      while (!idStep.done) {
        yield idStep.value
        idStep = idGen.next()
      }

      if (idStep.value.success) {
        const modifierTokens: Token<'MODIFIER'>[] = [{
          type: 'MODIFIER',
          value: idStep.value.value!.value,
          span: idStep.value.value!.span,
          kind: idStep.value.value!.value,
        }]
        consumed += idStep.value.consumed

        skipWhitespace(stream)
        if (current(stream).value === '.') {
          const savedPos = stream.position
          const dotGen = literal('.')(stream, depth + 1)
          let dotStep = dotGen.next()
          while (!dotStep.done) {
            yield dotStep.value
            dotStep = dotGen.next()
          }

          if (dotStep.value.success) {
            const nextGen = identifier(stream, depth + 1)
            let nextStep = nextGen.next()
            while (!nextStep.done) {
              yield nextStep.value
              nextStep = nextGen.next()
            }

            if (nextStep.value.success) {
              modifierTokens.push({
                type: 'MODIFIER',
                value: nextStep.value.value!.value,
                span: nextStep.value.value!.span,
                kind: nextStep.value.value!.value,
              })
              consumed += dotStep.value.consumed + nextStep.value.consumed
            } else {
              stream.position = savedPos
            }
          }
        }

        // The name only charges the mark when a bracket follows it
        // (`^name["x"]`). Otherwise it is a term of its own, read the same on
        // either side of the mark: `k = v` is three roots, like `k = 1`.
        const after = current(stream)
        const endPos = getPosition(stream)
        const lastMod = modifierTokens[modifierTokens.length - 1]!
        if (
          after.type === 'CONTAINER_OPEN'
          && after.span.start.offset === lastMod.span.end.offset
        ) {
          modifiers = {
            type: 'ModifierChain',
            span: { start: startPos, end: endPos },
            modifiers: modifierTokens,
          }
        } else {
          stream.position = beforeModName
          consumed = consumedBeforeModName
        }
      }
    }

    // Optional subject:
    // 1. Tight prefix act chains (`~!x`, `~*x`, `*~x`, `%$x`, `#$[x]`, `@~x`, `@.x`, `$%[x]`):
    //    any unlabeled prefix operator glued directly to another mark/particle/annotation
    //    binds right-to-left (nearest mark to the operand binds first).
    // 2. Operator-specific spaced or structural subjects (`^"setup"`, `?(scope)`, `~<consequence>`, `@"path"`).
    let subject: TermNode | undefined
    const gluedNext = current(stream)
    const isGluedToOperator = !operatorLabel
      && operatorToken.span.end.offset === gluedNext.span.start.offset
      && (
        gluedNext.type === 'OPERATOR'
        || gluedNext.type === 'PARTICLE'
        || gluedNext.type === 'ANNOTATION'
        || gluedNext.type === 'APPOSITION'
        || (operatorToken.value === '$' && !modifiers && gluedNext.type === 'CAPSULE_OPEN')
      )

    if (isGluedToOperator) {
      const chainTargets: Parser<TermNode>[] = [
        appositionNode,
        annotationNode,
        particleNode,
        pathRefNode,
        referenceNode,
        ...(operatorToken.value === '$' && !modifiers ? [capsuleNode] : []),
        operationNode,
      ]
      const subjGen = choice<TermNode>(...chainTargets)(stream, depth + 1)
      let subjStep = subjGen.next()
      while (!subjStep.done) {
        yield subjStep.value
        subjStep = subjGen.next()
      }
      if (subjStep.value.success) {
        subject = subjStep.value.value!
        consumed += subjStep.value.consumed
      }
    }

    if (!subject && operatorToken.value === '^') {
      skipWhitespace(stream)
      if (current(stream).type === 'STRING' || current(stream).type === 'IDENTIFIER' || current(stream).type === 'OPERATOR' || current(stream).type === 'CAPSULE_OPEN') {
        const subjGen = choice<TermNode>(pathRefNode, referenceNode, identifierNode, literalNode, capsuleNode, scopeNode, wildcardNode, spreadNode)(stream, depth + 1)
        let subjStep = subjGen.next()
        while (!subjStep.done) {
          yield subjStep.value
          subjStep = subjGen.next()
        }

        if (subjStep.value.success) {
          subject = subjStep.value.value!
          consumed += subjStep.value.consumed
        }
      }
    } else if (!subject && operatorToken.value === '=') {
      // Bias anchor: the from-pole of a bias edge (`=@node{…}`, `=~"path"{…}`).
      skipWhitespace(stream)
      if (current(stream).type === 'OPERATOR') {
        const subjGen = choice<TermNode>(pathRefNode, referenceNode)(stream, depth + 1)
        let subjStep = subjGen.next()
        while (!subjStep.done) {
          yield subjStep.value
          subjStep = subjGen.next()
        }
        if (subjStep.value.success) {
          subject = subjStep.value.value!
          consumed += subjStep.value.consumed
        }
      }
    } else if (!subject && operatorToken.value === '?') {
      skipWhitespace(stream)
      if (current(stream).type === 'CONTAINER_OPEN' && current(stream).value === '(') {
        const scopeGen = scopeNode(stream, depth + 1)
        let scopeStep = scopeGen.next()
        while (!scopeStep.done) {
          yield scopeStep.value
          scopeStep = scopeGen.next()
        }
        if (scopeStep.value.success) {
          subject = scopeStep.value.value!
          consumed += scopeStep.value.consumed
        } else if (readStop(stream, current(stream)).unclosed) {
          // Words that do not read as a test stay the question's own text,
          // below. A test cut short by a missing close is not text: it fails,
          // so the reader can say what is owed.
          return { success: false, consumed: 0, error: scopeStep.value.error }
        }
      }
    } else if (!subject && operatorToken.value === '~') {
      // Membrane potential: ~<consequence> (not path-shaped PathRef).
      skipWhitespace(stream)
      if (current(stream).type === 'CAPSULE_OPEN') {
        const subjGen = capsuleNode(stream, depth + 1)
        let subjStep = subjGen.next()
        while (!subjStep.done) {
          yield subjStep.value
          subjStep = subjGen.next()
        }
        if (subjStep.value.success) {
          subject = subjStep.value.value!
          consumed += subjStep.value.consumed
        }
      }
    } else if (!subject && operatorToken.value === '@') {
      // Perspective lens: @"appendix.spw" or spaced @ ~"path" as subject payload.
      skipWhitespace(stream)
      if (current(stream).type === 'STRING') {
        const litGen = literalNode(stream, depth + 1)
        let litStep = litGen.next()
        while (!litStep.done) {
          yield litStep.value
          litStep = litGen.next()
        }
        if (litStep.value.success) {
          subject = litStep.value.value!
          consumed += litStep.value.consumed
        }
      } else if (current(stream).type === 'OPERATOR' && current(stream).value === '~') {
        const subjGen = choice<TermNode>(pathRefNode)(stream, depth + 1)
        let subjStep = subjGen.next()
        while (!subjStep.done) {
          yield subjStep.value
          subjStep = subjGen.next()
        }
        if (subjStep.value.success) {
          subject = subjStep.value.value!
          consumed += subjStep.value.consumed
        }
      }
    }

    // A name written against ? or #, when a frame or body follows it at once:
    // `?"probes"[…]`, `#<notes>{…}`. Without one the name stays line payload.
    // Mid-line, `?<a>` keeps the medial capsule it already reads as.
    const beforeName = { position: stream.position, consumed }
    let namedBlock = false
    if (
      INLINE_PAYLOAD_OPERATORS.has(operatorToken.value)
      && !subject
      && (current(stream).type !== 'CAPSULE_OPEN' || startsItsLine(stream, opIndex))
      && nameLeadsContainer(stream, operatorToken)
    ) {
      const nameGen = choice<TermNode>(literalNode, capsuleNode)(stream, depth + 1)
      let nameStep = nameGen.next()
      while (!nameStep.done) {
        yield nameStep.value
        nameStep = nameGen.next()
      }
      if (nameStep.value.success) {
        subject = nameStep.value.value!
        consumed += nameStep.value.consumed
        namedBlock = true
      }
    }

    /** A named block that does not read gives its name back to the line payload. */
    const releaseName = () => {
      stream.position = beforeName.position
      consumed = beforeName.consumed
      subject = undefined
      namedBlock = false
    }

    // Optional frame
    let frame: FrameNode | undefined
    skipWhitespace(stream)
    if (current(stream).value === '[') {
      const frameGen = frameNode(stream, depth + 1)
      let frameStep = frameGen.next()
      while (!frameStep.done) {
        yield frameStep.value
        frameStep = frameGen.next()
      }

      if (frameStep.value.success) {
        frame = frameStep.value.value
        consumed += frameStep.value.consumed
      } else if (namedBlock) {
        releaseName()
      } else {
        return { success: false, consumed: 0, error: frameStep.value.error }
      }
    }

    // Optional body
    let body: BodyNode | undefined
    skipWhitespace(stream)
    if (current(stream).value === '{') {
      // A capsule-led block is prose by declaration. Any other operation's body
      // is a record, where a stray mark would silently cut a value short.
      const outerGround = stream.proseGround
      stream.proseGround = subject?.type === 'Capsule'
      const bodyGen = bodyNode(stream, depth + 1)
      let bodyStep = bodyGen.next()
      while (!bodyStep.done) {
        yield bodyStep.value
        bodyStep = bodyGen.next()
      }
      stream.proseGround = outerGround

      if (bodyStep.value.success) {
        body = bodyStep.value.value
        consumed += bodyStep.value.consumed
      } else if (namedBlock) {
        releaseName()
        frame = undefined
      } else {
        return { success: false, consumed: 0, error: bodyStep.value.error }
      }
    }

    // Optional inline payload for line-scoped operators (#, ?)
    // Skip when ? already bound a Scope subject or carries an intrinsic _label — keep probes inspectable.
    let linePayload: ProseChunkNode | undefined
    if (
      !frame
      && !body
      && !subject
      && !(operatorToken.value === '?' && operatorLabel)
      && !operatorLabel?.value.startsWith('_')
      && INLINE_PAYLOAD_OPERATORS.has(operatorToken.value)
      && current(stream).type !== 'COLON'
    ) {
      skipWhitespace(stream)
      const isHashHeader = operatorToken.value === '#' && startsItsLine(stream, opIndex)
      const payload = readLinePayload(stream, operatorToken, isHashHeader)
      if (payload.node) {
        linePayload = payload.node
      }
      consumed += payload.consumed
    }

    const endPos = getPosition(stream)
    const coupling = operatorLabel
      ? (operatorLabel.value.startsWith('_') ? 'intrinsic' : 'referential')
      : undefined
    const node: OperationNode = {
      type: 'Operation',
      span: { start: startPos, end: endPos },
      ...(coupling ? { coupling } : {}),
      modifiers,
      operator: operatorToken as Token<'OPERATOR'>,
      operatorLabel,
      frame,
      body,
      subject,
      linePayload,
    }

    return { success: true, value: node, consumed }
  }
)

// bulletNode — extracted to ./bullets.ts
export { bulletNode } from './bullets'

/**
 * Term: operation | scope | reference
 * Note: Uses lazy() to handle circular dependency with containers.ts
 */
export const termNode: Parser<TermNode> = lazy(() => named('term',
  function* termParser(stream, depth) {
    const token = current(stream)
    const nextToken = peek(stream, 1)

    if (startsPerspective(stream)) return yield* perspectiveNode(stream, depth + 1)

    // Commit ?match to the match grammar so malformed match syntax
    // cannot silently fall back to generic ? operation parsing.
    if (
      token.type === 'OPERATOR'
      && token.value === '?'
      && nextToken?.type === 'IDENTIFIER'
      && nextToken.value === 'match'
    ) {
      const matchGen = matchNode(stream, depth + 1)
      let matchStep = matchGen.next()
      while (!matchStep.done) {
        yield matchStep.value
        matchStep = matchGen.next()
      }

      if (matchStep.value.success) {
        return {
          success: true,
          value: matchStep.value.value!,
          consumed: matchStep.value.consumed,
        }
      }

      return {
        success: false,
        consumed: 0,
        error: matchStep.value.error ?? {
          message: 'Invalid match expression',
          expected: ['?match[expression]{ pattern => handler }'],
          found: current(stream).type,
          recoverable: false,
        },
      }
    }

    // Commit glued `<op>_label` (`@_label`, `?_temperature`, `%_heat`, `=_bias`)
    // to operation parsing so intrinsic labels are never swallowed as bare
    // references or split across neighbouring rules.
    if (
      token.type === 'OPERATOR'
      && nextToken?.type === 'IDENTIFIER'
      && nextToken.value.startsWith('_')
      && token.span.end.offset === nextToken.span.start.offset
    ) {
      const opGen = operationNode(stream, depth + 1)
      let opStep = opGen.next()
      while (!opStep.done) {
        yield opStep.value
        opStep = opGen.next()
      }

      if (opStep.value.success) {
        return {
          success: true,
          value: opStep.value.value!,
          consumed: opStep.value.consumed,
        }
      }

      return {
        success: false,
        consumed: 0,
        error: opStep.value.error ?? {
          message: 'Invalid intrinsic operator coupling',
          expected: ['<op>_label'],
          found: current(stream).type,
          recoverable: false,
        },
      }
    }

    const fallbackGen = choice<TermNode>(
      blockScalarNode,
      streamEntryNode,
      bulletNode,
      appositionNode,
      annotationNode,
      particleNode,
      pathRefNode,
      referenceNode,
      operationNode,
      identifierNode,
      wildcardNode,
      spreadNode,
      scopeNode,
      literalNode,
      capsuleNode,
      frameNode,
      streamNode,
      nrangeNode,
      bodyNode,
      proseTextRunNode
    )(stream, depth + 1)

    let fallbackStep = fallbackGen.next()
    while (!fallbackStep.done) {
      yield fallbackStep.value
      fallbackStep = fallbackGen.next()
    }

    return fallbackStep.value
  }
))

/** `[…]` `{…}` `(…)` open the noun's mode, body, and scope — not a new head term. */
function isNounPostfixOpener(token: Token): boolean {
  return token.value === '['
    || token.value === '{'
    || (token.value === '(' && token.type === 'CONTAINER_OPEN')
}

interface TermSlotBundle {
  frame?: FrameNode
  body?: BodyNode
  scope?: ScopeNode
  capsule?: CapsuleNode
  slotOrder: SlotAttachmentKind[]
}

function hasTermSlots(slots: TermSlotBundle): boolean {
  return Boolean(slots.frame || slots.body || slots.scope || slots.capsule)
}

/**
 * Fold loose noun postfix slots onto a chain arm (`Identifier`, `Reference`, or
 * `Operation`) so multi-term equations and pipelines (`pulse[t] - draw[t]`,
 * `f(x) + g(y)`, `forge[15<min>] ~> worker[allowlist]`) keep each arm's slots
 * instead of floating the first arm's slots across the connector and stranding
 * subsequent arms' slots as detached statements.
 */
function foldSlotsIntoTerm(term: TermNode, slots: TermSlotBundle): TermNode {
  if (!hasTermSlots(slots)) return term
  if (term.type !== 'Identifier' && term.type !== 'Reference' && term.type !== 'Operation') {
    return term
  }
  let lastEnd = term.span.end
  for (const node of [slots.frame, slots.body, slots.scope, slots.capsule]) {
    if (node && node.span.end.offset > lastEnd.offset) {
      lastEnd = node.span.end
    }
  }
  const mergedOrder: SlotAttachmentKind[] = [...(term.slotOrder ?? [])]
  for (const k of slots.slotOrder) {
    if (!mergedOrder.includes(k)) mergedOrder.push(k)
  }
  return {
    ...term,
    span: { start: term.span.start, end: lastEnd },
    ...(slots.frame && !term.frame ? { frame: slots.frame } : {}),
    ...(slots.body && !term.body ? { body: slots.body } : {}),
    ...(slots.scope && !term.scope ? { scope: slots.scope } : {}),
    ...(slots.capsule && !term.capsule ? { capsule: slots.capsule } : {}),
    ...(mergedOrder.length ? { slotOrder: mergedOrder } : {}),
  }
}

type TermAttachmentStep =
  | { failed: true; error?: ErrorEventData }
  | { failed: false; term: TermNode | undefined; slots: TermSlotBundle; consumed: number }

/**
 * Read same-line noun postfix containers (`[frame]`, `{body}`, `(scope)`, `<capsule>`),
 * medial/unit capsules (`117<usd/wk>`, `a<tag>b`), and glued postfix marks /
 * mark-slots (`55%`, `door~!`, `x%[count]`) for one term arm.
 */
function* readTermAttachments(
  stream: TokenStream,
  depth: number,
  initialTerm: TermNode | undefined,
  termStartIndex: number,
  anchorLine: number,
): Generator<ParseEvent, TermAttachmentStep, void> {
  let term = initialTerm
  let consumed = 0
  let postfixFrame: FrameNode | undefined
  let postfixBody: BodyNode | undefined
  let postfixScope: ScopeNode | undefined
  let postfixCapsule: CapsuleNode | undefined
  const slotOrder: SlotAttachmentKind[] = []
  const headOp = term?.type === 'Operation' ? term : undefined

  while (!headOp?.observer) {
    const saved = stream.position
    const savedConsumed = consumed
    skipWhitespace(stream)
    const opener = current(stream)
    if (opener.span.start.line !== anchorLine) {
      stream.position = saved
      break
    }

    if (!postfixFrame && !headOp?.frame && opener.value === '[') {
      const frameGen = frameNode(stream, depth + 1)
      let frameStep = frameGen.next()
      while (!frameStep.done) {
        yield frameStep.value
        frameStep = frameGen.next()
      }
      if (!frameStep.value.success) {
        return { failed: true, error: frameStep.value.error }
      }
      postfixFrame = frameStep.value.value
      slotOrder.push('frame')
      consumed += frameStep.value.consumed
      continue
    }

    if (!postfixBody && !headOp?.body && opener.value === '{') {
      const bodyGen = bodyNode(stream, depth + 1)
      let bodyStep = bodyGen.next()
      while (!bodyStep.done) {
        yield bodyStep.value
        bodyStep = bodyGen.next()
      }
      if (!bodyStep.value.success) {
        return { failed: true, error: bodyStep.value.error }
      }
      postfixBody = bodyStep.value.value
      slotOrder.push('body')
      consumed += bodyStep.value.consumed
      continue
    }

    if (!postfixScope && !headOp?.scope && opener.value === '(' && opener.type === 'CONTAINER_OPEN') {
      const scopeGen = scopeNode(stream, depth + 1)
      let scopeStep = scopeGen.next()
      while (!scopeStep.done) {
        yield scopeStep.value
        scopeStep = scopeGen.next()
      }
      if (!scopeStep.value.success) {
        return { failed: true, error: scopeStep.value.error }
      }
      postfixScope = scopeStep.value.value
      slotOrder.push('scope')
      consumed += scopeStep.value.consumed
      continue
    }

    if (!postfixCapsule && !headOp?.capsule && opener.type === 'CAPSULE_OPEN') {
      const capGen = capsuleNode(stream, depth + 1)
      let capStep = capGen.next()
      while (!capStep.done) {
        yield capStep.value
        capStep = capGen.next()
      }
      if (!capStep.value.success) {
        stream.position = saved
        consumed = savedConsumed
        break
      }
      const opAlreadySlotted = Boolean(
        term?.type === 'Operation' && (term.frame || term.body),
      )
      const afterCap = stream.position
      skipWhitespace(stream)
      const nextOpener = current(stream)
      const followedBySlot = Boolean(term && canTakePostfixMark(term))
        && nextOpener.span.start.line === anchorLine
        && isNounPostfixOpener(nextOpener)
      stream.position = afterCap

      if (postfixFrame || postfixBody || postfixScope || opAlreadySlotted || followedBySlot) {
        postfixCapsule = capStep.value.value
        slotOrder.push('capsule')
        consumed += capStep.value.consumed
        continue
      }
      stream.position = saved
      consumed = savedConsumed
      break
    }

    stream.position = saved
    break
  }

  while (term && !(postfixFrame || postfixBody || postfixScope || postfixCapsule)) {
    const saved = stream.position
    skipWhitespace(stream)
    if (current(stream).type !== 'CAPSULE_OPEN' || current(stream).span.start.line !== anchorLine) {
      stream.position = saved
      break
    }

    const capGen = capsuleNode(stream, depth + 1)
    let capStep = capGen.next()
    while (!capStep.done) {
      yield capStep.value
      capStep = capGen.next()
    }

    if (!capStep.value.success) {
      stream.position = saved
      break
    }

    const shell = capStep.value.value!
    let right: TermNode | undefined
    const afterCap = stream.position
    skipWhitespace(stream)
    // Prefer a tight same-line right arm; never cross a line break or swallow connectors / closers.
    const rightTok = current(stream)
    if (
      rightTok.span.start.line === shell.span.end.line
      && rightTok.type !== 'EOF'
      && rightTok.type !== 'CONNECTOR'
      && rightTok.type !== 'COLON'
      && rightTok.type !== 'CONTAINER_CLOSE'
      && rightTok.type !== 'CAPSULE_CLOSE'
      && rightTok.type !== 'STREAM_CLOSE'
      && rightTok.type !== 'NRANGE_CLOSE'
      && !(rightTok.type === 'OPERATOR' && rightTok.value === '<>')
    ) {
      const rightGen = termNode(stream, depth + 1)
      let rightStep = rightGen.next()
      while (!rightStep.done) {
        yield rightStep.value
        rightStep = rightGen.next()
      }
      if (rightStep.value.success && rightStep.value.consumed > 0) {
        right = rightStep.value.value!
        consumed += rightStep.value.consumed
      } else {
        stream.position = afterCap
      }
    } else {
      stream.position = afterCap
    }

    consumed += capStep.value.consumed
    const endPos = getPosition(stream)
    const medial: CapsuleNode = {
      ...shell,
      type: 'Capsule',
      span: { start: term.span.start, end: right?.span.end ?? shell.span.end ?? endPos },
      left: term,
      right,
      placement: 'medial',
    }
    term = medial
  }

  // Marks glued to a completed head or slotted phrase bind postfix
  // (`foo=`, `ba!!`, `door~`, `door~!`, `door[closed]~`, `86%`), wrapping nearest first.
  if (term) {
    for (let pass = 0; ; pass++) {
      const hasSlots = pass === 0 && Boolean(postfixFrame || postfixBody || postfixScope || postfixCapsule)
      const op = term.type === 'Operation' ? term : undefined
      const bare = term.type
      const ownSlot = (kind: 'frame' | 'body' | 'scope') =>
        Boolean(op?.[kind]) && !(op?.afterMark ?? []).includes(kind)
      const headSlots = new Set<string>([
        ...(postfixFrame || ownSlot('frame') || bare === 'Frame' ? ['['] : []),
        ...(postfixBody || ownSlot('body') || bare === 'Body' ? ['{'] : []),
        ...(postfixScope || ownSlot('scope') || bare === 'Scope' ? ['('] : []),
      ])
      const postfixCount = countPostfixMarks(stream, term, termStartIndex, headSlots)
      for (let i = 0; i < postfixCount; i++) {
        const opGen = operator(stream, depth + 1)
        let opStep = opGen.next()
        while (!opStep.done) {
          yield opStep.value
          opStep = opGen.next()
        }
        if (!opStep.value.success || !opStep.value.value) break
        consumed += opStep.value.consumed
        const operatorToken = opStep.value.value as Token<'OPERATOR'>
        const attachSlots = i === 0 && hasSlots
        term = {
          type: 'Operation',
          position: 'postfix',
          span: { start: term.span.start, end: operatorToken.span.end },
          operator: operatorToken,
          subject: term,
          ...(attachSlots
            ? {
                frame: postfixFrame,
                body: postfixBody,
                scope: postfixScope,
                capsule: postfixCapsule,
                ...(slotOrder.length ? { slotOrder: [...slotOrder] } : {}),
              }
            : {}),
        }
        if (attachSlots) {
          postfixFrame = undefined
          postfixBody = undefined
          postfixScope = undefined
          postfixCapsule = undefined
          slotOrder.length = 0
        }
      }

      let took = false
      if (postfixCount > 0 && term.type === 'Operation' && term.position === 'postfix') {
        const markEnd: number = term.operator.span.end.offset
        for (;;) {
          const saved = stream.position
          if (took) skipWhitespace(stream)
          const opener = current(stream)
          const kind = opener.type === 'CONTAINER_OPEN'
            && (took ? opener.span.start.line === term.span.end.line : opener.span.start.offset === markEnd)
            ? ({ '[': 'frame', '{': 'body', '(': 'scope' } as const)[opener.value as '[' | '{' | '(']
            : undefined
          if (!kind || term[kind]) {
            stream.position = saved
            break
          }
          const slotGen = kind === 'frame'
            ? frameNode(stream, depth + 1)
            : kind === 'body' ? bodyNode(stream, depth + 1) : scopeNode(stream, depth + 1)
          let slotStep = slotGen.next()
          while (!slotStep.done) {
            yield slotStep.value
            slotStep = slotGen.next()
          }
          if (!slotStep.value.success || !slotStep.value.value) {
            stream.position = saved
            break
          }
          const slot = slotStep.value.value
          consumed += slotStep.value.consumed
          const held = term as OperationNode
          term = {
            ...held,
            span: { start: held.span.start, end: slot.span.end },
            [kind]: slot,
            slotOrder: [...(held.slotOrder ?? []), kind],
            afterMark: [...(held.afterMark ?? []), kind],
          } as OperationNode
          took = true
        }
      }
      if (!took) break
    }
  }

  return {
    failed: false,
    term,
    slots: {
      frame: postfixFrame,
      body: postfixBody,
      scope: postfixScope,
      capsule: postfixCapsule,
      slotOrder,
    },
    consumed,
  }
}

/**
 * A charge-sign with no further noun ends here.
 * A following line is the next sequence step. `..` is an interval, not a boundary,
 * so it stays outside this enhancement.
 */
function chargeEndsExpression(token: Token, chargeLine: number): boolean {
  if (token.span.start.line !== chargeLine) return true
  if (
    token.type === 'EOF'
    || token.type === 'CONTAINER_CLOSE'
    || token.type === 'CAPSULE_CLOSE'
    || token.type === 'STREAM_CLOSE'
    || token.type === 'NRANGE_CLOSE'
    || token.type === 'COMMA'
    || token.type === 'ARROW'
    || token.type === 'COLON'
  ) return true
  return isScheduleSeparator(token)
}

/** A valence chain read as a name: `boon` or `boon.honk` standing where a key stands. */
function valenceKey(chain: ModifierChainNode): IdentifierNode {
  const segments = chain.modifiers.map(modifier => modifier.value)
  return {
    type: 'Identifier',
    span: chain.span,
    token: {
      type: 'IDENTIFIER',
      value: segments.join('.'),
      span: chain.span,
      identifier: { segments, qualified: segments.length > 1 },
    },
  }
}

/**
 * Expression: charge-sign? term (connector term)*
 *
 * `boon` / `boon.honk` attach as ModifierChain and the noun parse continues.
 * Before a colon the same words are a key (`boon: "preloader"`), not a charge.
 * A chain followed by an operator (`boon!`, `boon.home`, `boon.honk!`) stays
 * the operation prefix it already was. `boon..honk` stays an interval.
 */
export const expressionImpl: Parser<ExpressionNode> = named('expression',
  function* expressionParser(stream, depth) {
    const startPos = getPosition(stream)

    skipWhitespace(stream)
    const origin = stream.position
    let charge: ModifierChainNode | undefined
    let chargeConsumed = 0
    let keyTerm: IdentifierNode | undefined

    if (current(stream).type === 'MODIFIER') {
      const modGen = modifierChain(stream, depth + 1)
      let modStep = modGen.next()
      while (!modStep.done) {
        yield modStep.value
        modStep = modGen.next()
      }

      if (modStep.value.success) {
        skipWhitespace(stream)
        const next = current(stream)
        // Operation prefixes stay operations. `boon..honk` is an interval, not a charge.
        const interval = next.type === 'CONNECTOR' && next.value === '..'
        const chain = modStep.value.value!
        if (next.type === 'OPERATOR' || interval) {
          stream.position = origin
        } else if (next.type === 'COLON' && next.span.start.line === chain.span.end.line) {
          // Before a colon the word is a key, not a charge: `boon: "preloader"`.
          keyTerm = valenceKey(chain)
          chargeConsumed = modStep.value.consumed
        } else {
          charge = chain
          chargeConsumed = modStep.value.consumed
        }
      } else {
        stream.position = origin
      }
    }

    const chargeLine = charge?.span.end.line
    const heldForPostfix = charge !== undefined
      && chargeLine !== undefined
      && current(stream).span.start.line === chargeLine
      && isNounPostfixOpener(current(stream))
    const chargeOnly = charge !== undefined
      && chargeLine !== undefined
      && !heldForPostfix
      && chargeEndsExpression(current(stream), chargeLine)

    let headTerm: TermNode | undefined = keyTerm
    let consumed = chargeConsumed
    const headStartIndex = keyTerm ? origin : stream.position

    if (!headTerm && !heldForPostfix && !chargeOnly) {
      const firstGen = termNode(stream, depth + 1)
      let firstStep = firstGen.next()
      while (!firstStep.done) {
        yield firstStep.value
        firstStep = firstGen.next()
      }

      if (!firstStep.value.success) {
        const stalled = current(stream)
        if (charge && chargeLine !== undefined && chargeEndsExpression(stalled, chargeLine)) {
          // The chain is the whole expression (`[honk]`, `{boon.honk}`).
        } else {
          stream.position = origin
          return { success: false, consumed: 0, error: firstStep.value.error }
        }
      } else {
        headTerm = firstStep.value.value!
        consumed += firstStep.value.consumed
      }
    }

    if (!headTerm && !charge) {
      stream.position = origin
      return {
        success: false,
        consumed: 0,
        error: {
          message: 'Expected an expression',
          expected: ['Expression'],
          found: current(stream).type,
          recoverable: true,
        },
      }
    }

    const headLine = headTerm?.span.end.line ?? chargeLine!
    const headAttached = yield* readTermAttachments(stream, depth, headTerm, headStartIndex, headLine)
    if (headAttached.failed) {
      return { success: false, consumed: 0, error: headAttached.error }
    }
    headTerm = headAttached.term
    consumed += headAttached.consumed
    let postfixFrame = headAttached.slots.frame
    let postfixBody = headAttached.slots.body
    let postfixScope = headAttached.slots.scope
    let postfixCapsule = headAttached.slots.capsule
    let slotOrder = headAttached.slots.slotOrder

    const terms: TermNode[] = headTerm ? [headTerm] : []
    const connectors: Token<'CONNECTOR'>[] = []

    // Binding: <term> : <expression>
    skipWhitespace(stream)
    if (headTerm && current(stream).type === 'COLON') {
      const colonGen = colon(stream, depth + 1)
      let colonStep = colonGen.next()
      while (!colonStep.done) {
        yield colonStep.value
        colonStep = colonGen.next()
      }

      if (!colonStep.value.success) {
        return { success: false, consumed: 0, error: colonStep.value.error }
      }
      consumed += colonStep.value.consumed

      skipWhitespace(stream)
      // A key whose value is not written yet (`role:` before `]`, `,`, `;`,
      // `>` or the end) reads as a binding owed its value, as an open `[`
      // reads as owed its `]`. The value is empty and placed where it goes.
      if (endsKeyValue(current(stream))) {
        const endPos = lastColonEnd(stream)
        const at = endPos
        const binding: BindingNode = {
          type: 'Binding',
          span: { start: startPos, end: endPos },
          key: headTerm,
          value: { type: 'Expression', span: { start: at, end: at }, terms: [], connectors: [] },
          hole: true,
        }
        const node: ExpressionNode = {
          type: 'Expression',
          span: { start: startPos, end: endPos },
          terms: [binding as unknown as TermNode],
          connectors: [],
          ...(charge ? { modifiers: charge } : {}),
          frame: postfixFrame,
          body: postfixBody,
          scope: postfixScope,
          capsule: postfixCapsule,
          ...(slotOrder.length ? { slotOrder } : {}),
        }
        return { success: true, value: node, consumed }
      }

      const rhsGen = expressionNode(stream, depth + 1)
      let rhsStep = rhsGen.next()
      while (!rhsStep.done) {
        yield rhsStep.value
        rhsStep = rhsGen.next()
      }

      if (!rhsStep.value.success) {
        return { success: false, consumed: 0, error: rhsStep.value.error }
      }
      consumed += rhsStep.value.consumed

      const endPos = getPosition(stream)
      const binding: BindingNode = {
        type: 'Binding',
        span: { start: startPos, end: endPos },
        key: headTerm,
        value: rhsStep.value.value!,
      }

      const node: ExpressionNode = {
        type: 'Expression',
        span: { start: startPos, end: endPos },
        terms: [binding as unknown as TermNode],
        connectors: [],
        ...(charge ? { modifiers: charge } : {}),
        frame: postfixFrame,
        body: postfixBody,
        scope: postfixScope,
        capsule: postfixCapsule,
        ...(slotOrder.length ? { slotOrder } : {}),
      }

      return { success: true, value: node, consumed }
    }

    // (connector term)*
    //
    // A chain stays on its line. `@location: docs/` ends with a trailing path
    // separator, and without this the chain reached across the newline to take
    // the next line's key as its right-hand term — collapsing both lines.
    // A charge with no subject is not a chain arm; leave a following connector alone.
    while (headTerm) {
      skipWhitespace(stream)
      const connTok = current(stream)
      if (connTok.type !== 'CONNECTOR') break
      // `;` / `||` rank as sequence separators, not chain connectors: they join
      // sibling steps (`<< ~ ; ? ; % >>`), so leave them for sequenceImpl to
      // record between expressions rather than pulling a right-hand term here.
      if (isScheduleSeparator(connTok)) break
      // The connector must continue the line it is chaining, not open a new one.
      // Otherwise `.. a: "x"` followed by `.. b: "y"` reads the second bullet's
      // marker as a connector and swallows both lines into one expression.
      if (connTok.span.start.line !== lastSignificantLine(stream)) break

      const connGen = connector(stream, depth + 1)
      let connStep = connGen.next()
      while (!connStep.done) {
        yield connStep.value
        connStep = connGen.next()
      }

      if (!connStep.value.success) break

      // Fold any loose slots on the leading noun arm before extending the chain,
      // so `pulse[t] - draw[t]` and `f(x) + g(y)` keep each arm's own brackets.
      if (connectors.length === 0 && terms[0]) {
        const leadingSlots: TermSlotBundle = {
          frame: postfixFrame,
          body: postfixBody,
          scope: postfixScope,
          capsule: postfixCapsule,
          slotOrder,
        }
        if (hasTermSlots(leadingSlots)) {
          terms[0] = foldSlotsIntoTerm(terms[0], leadingSlots)
          postfixFrame = undefined
          postfixBody = undefined
          postfixScope = undefined
          postfixCapsule = undefined
          slotOrder = []
        }
      }

      connectors.push(connStep.value.value! as Token<'CONNECTOR'>)
      consumed += connStep.value.consumed

      skipWhitespace(stream)
      // `@location: docs/` ends with a trailing separator; the next line's key
      // is not its right-hand term.
      if (current(stream).span.start.line !== connTok.span.start.line) break
      const rhsStartIndex = stream.position
      const termGen = termNode(stream, depth + 1)
      let termStep = termGen.next()
      while (!termStep.done) {
        yield termStep.value
        termStep = termGen.next()
      }

      if (!termStep.value.success) break

      let rhsTerm = termStep.value.value!
      consumed += termStep.value.consumed

      const rhsAttached = yield* readTermAttachments(
        stream,
        depth,
        rhsTerm,
        rhsStartIndex,
        rhsTerm.span.end.line,
      )
      if (rhsAttached.failed) {
        return { success: false, consumed: 0, error: rhsAttached.error }
      }
      consumed += rhsAttached.consumed
      rhsTerm = foldSlotsIntoTerm(rhsAttached.term!, rhsAttached.slots)

      terms.push(rhsTerm)
    }

    const endPos = getPosition(stream)
    const node: ExpressionNode = {
      type: 'Expression',
      span: { start: startPos, end: endPos },
      terms,
      connectors,
      ...(charge ? { modifiers: charge } : {}),
      frame: postfixFrame,
      body: postfixBody,
      scope: postfixScope,
      capsule: postfixCapsule,
      ...(slotOrder.length ? { slotOrder } : {}),
    }

    return { success: true, value: node, consumed }
  }
)

/**
 * Sequence separators — one table, uniform treatment.
 *
 * Every mark here joins *sibling steps*: `a, b` and `a => b` both yield a
 * two-expression Sequence, differing only in the recorded separator. `=>` is
 * the form-sequence arrow taught by docs/learn/cheat-sheet.md and split by
 * canonical/form-sequence.ts; parsing it here keeps the taught notation and the
 * parsed notation the same shape.
 *
 * Plain CONNECTOR chains (`..`, `->`, `~>`, `|`, `/`, `+`) are deliberately absent:
 * they bind one level tighter, inside a single Expression at chainNode, so
 * `a -> b` / `a ~> b` is one chained Expression rather than two steps. The `;` / `||`
 * schedule pair is the exception — it lexes as CONNECTOR but ranks *here*
 * (see {@link isScheduleSeparator}), because the canon writes CA pipelines and
 * claim lists as `<< a ; b ; c >>` / `<< a || b >>` and means sibling steps.
 */
export const SEQUENCE_SEPARATOR_TYPES = ['COMMA', 'ARROW'] as const
export type SequenceSeparatorType = (typeof SEQUENCE_SEPARATOR_TYPES)[number]
const SEQUENCE_SEPARATOR_SET: ReadonlySet<string> = new Set(SEQUENCE_SEPARATOR_TYPES)

/**
 * The schedule pair: `;` sequential, `||` parallel.
 *
 * docs/theory/spw/flow-protocol-sigils.spw: "; sequential , || parallel inside
 * <<". Both lex as CONNECTOR tokens; the grammar, not the lexer, decides they
 * separate sibling steps instead of chaining terms.
 */
const SCHEDULE_SEPARATOR_VALUES: ReadonlySet<string> = new Set([';', '||'])

/** Tokens after a key's colon that leave its value unwritten: the end, a close, or a separator. */
const KEY_VALUE_ENDS = new Set<TokenType>([
  'EOF',
  'CONTAINER_CLOSE',
  'CAPSULE_CLOSE',
  'STREAM_CLOSE',
  'NRANGE_CLOSE',
  'COMMA',
  'ARROW',
])

export function endsKeyValue(token: Token): boolean {
  return KEY_VALUE_ENDS.has(token.type) || isScheduleSeparator(token)
}

/** The end of the colon just read: a key or parameter owed its value ends there. */
export function lastColonEnd(stream: TokenStream) {
  for (let i = stream.position - 1; i >= 0; i--) {
    const token = stream.tokens[i]!
    if (token.type === 'COLON') return token.span.end
  }
  return getPosition(stream)
}

/** True when a CONNECTOR token is the `;` / `||` schedule pair. */
export function isScheduleSeparator(token: Token): boolean {
  return token.type === 'CONNECTOR' && SCHEDULE_SEPARATOR_VALUES.has(token.value)
}

/** True when the token joins two sequence steps (as opposed to closing or chaining). */
export function isSequenceSeparator(token: Token): boolean {
  return SEQUENCE_SEPARATOR_SET.has(token.type) || isScheduleSeparator(token)
}

/**
 * Parser form of {@link isScheduleSeparator} — matches only `;` / `||`, so a
 * frame's `sepByOptional` can accept a schedule separator beside `,`.
 */
export const scheduleSeparator: Parser<Token<'CONNECTOR'>> = named('scheduleSeparator',
  function* scheduleSeparatorParser(stream, depth) {
    const tok = current(stream)
    if (!isScheduleSeparator(tok)) {
      return {
        success: false,
        consumed: 0,
        error: {
          message: `Expected ; or ||, found ${tok.type}:${tok.value}`,
          expected: [';', '||'],
          found: tok.value,
          recoverable: true,
        },
      }
    }
    return yield* connector(stream, depth + 1)
  }
)

/**
 * Sequence: expression (separator? expression)*
 */
export const sequenceImpl: Parser<SequenceNode> = named('sequence',
  function* sequenceParser(stream, depth) {
    const startPos = getPosition(stream)
    const expressions: ExpressionNode[] = []
    const separators: (Token<'COMMA'> | Token<'ARROW'> | Token<'CONNECTOR'> | undefined)[] = []
    let consumed = 0

    while (true) {
      skipWhitespace(stream)

      // Check for end of sequence (closing delimiter or EOF).
      // `>>` only ends the sequence when a `<<` is actually open; otherwise it
      // marks a stream entry (see streamEntryNode) and the sequence continues.
      const curr = current(stream)
      if (curr.type === 'EOF' ||
        curr.type === 'CONTAINER_CLOSE' ||
        (curr.type === 'STREAM_CLOSE' && stream.streamDepth > 0) ||
        curr.type === 'NRANGE_CLOSE' ||
        curr.type === 'CAPSULE_CLOSE') {
        break
      }

      const exprGen = expressionNode(stream, depth + 1)
      let step = exprGen.next()
      while (!step.done) {
        yield step.value
        step = exprGen.next()
      }

      if (!step.value.success || step.value.consumed === 0) break

      expressions.push(step.value.value!)
      consumed += step.value.consumed

      // Optional separator between steps — see SEQUENCE_SEPARATOR_TYPES
      skipWhitespace(stream)
      const sep = current(stream)
      if (isSequenceSeparator(sep)) {
        advance(stream)
        consumed += 1
        separators.push(sep as Token<'COMMA'> | Token<'ARROW'> | Token<'CONNECTOR'>)
      } else {
        separators.push(undefined)
      }
    }

    // separators[i] describes the gap after expressions[i]; a separator after
    // the last step joins nothing and is kept apart as trailing.
    const trailing = separators[expressions.length - 1]
    separators.length = Math.max(0, expressions.length - 1)

    const endPos = getPosition(stream)
    const node: SequenceNode = {
      type: 'Sequence',
      span: { start: startPos, end: endPos },
      expressions,
      separators,
      ...(trailing ? { trailing } : {}),
    }

    return { success: true, value: node, consumed }
  }
)
