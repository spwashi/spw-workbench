/**
 * Lexer-to-AST Structural Affordances
 *
 * Pure, O(n) / O(log n) structural navigation helpers bridging lexer tokens
 * and AST nodes without mutating `Token` or `ASTNode` shapes:
 *
 * - `indexTokenBrackets(tokens)`: single-pass bracket pairing, nesting depth,
 *   enclosing pair lookup, and unmatched opener/closer indices.
 * - `ancestryAtOffset(root, offset)`: outermost-to-innermost AST ancestry at a
 *   UTF-16 offset, enclosing `UniformContainer` chain, and deduplicated
 *   innermost-to-outermost `selectionLadder` (directly powering selection
 *   expansion in LSP, spw.quest, and factshift.center).
 * - `containerTokens(container, tokens, index?)`: O(log n) link from any
 *   `UniformContainer` to its lexer open/close tokens, nesting depth, and
 *   `leftGap` / `rightGap` edge topology.
 *
 * Zero DOM and zero Node imports so browser bundles and `.d.ts` releases can
 * share the exact same shapes.
 */

import { getNodeChildren } from '../instrumentation/audit'
import type { ASTNode, OperationNode, Span, Token, TokenGapEdge, TokenType } from '../types'
import {
  asUniformContainer,
  isContainerNode,
  type UniformContainer,
} from './uniform-container'

const OPEN_TO_CLOSE: Readonly<Record<string, string>> = Object.freeze({
  '(': ')',
  '[': ']',
  '{': '}',
  '<': '>',
  '<<': '>>',
  '((': '))',
})

const OPEN_TYPES = new Set<TokenType>(['CONTAINER_OPEN', 'CAPSULE_OPEN', 'STREAM_OPEN', 'NRANGE_OPEN'])
const CLOSE_TYPES = new Set<TokenType>(['CONTAINER_CLOSE', 'CAPSULE_CLOSE', 'STREAM_CLOSE', 'NRANGE_CLOSE'])

export type BracketSide = 'open' | 'close'

export interface TokenBracketIndex {
  /** Nesting depth at every token index (openers & matching closers sit at their enclosing depth). */
  depths: readonly number[]
  /** Open <-> close index mapping for matched delimiter tokens. */
  pairs: ReadonlyMap<number, number>
  /** Indices of opening delimiter tokens with no matching closer. */
  unmatchedOpens: readonly number[]
  /** Indices of closing delimiter tokens with no matching opener. */
  unmatchedCloses: readonly number[]
  depthAt(tokenIndex: number): number
  pairOf(tokenIndex: number): number | undefined
  sideOf(tokenIndex: number): BracketSide | undefined
  /** Innermost matched `[openIndex, closeIndex]` enclosing `tokenIndex`, or `null`. */
  enclosingPair(tokenIndex: number): [number, number] | null
}

/**
 * Single-pass O(n) bracket index over a lexer token stream.
 */
export function indexTokenBrackets(tokens: readonly Token[]): TokenBracketIndex {
  const depths = new Array<number>(tokens.length)
  const pairs = new Map<number, number>()
  const sides = new Map<number, BracketSide>()
  const stack: Array<{ index: number; close: string }> = []
  const unmatchedCloses: number[] = []
  // Track open stack frames that actually matched, for fast enclosingPair lookup.
  const matchedPairs: Array<[number, number]> = []

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!
    if (OPEN_TYPES.has(tok.type)) {
      const expected = OPEN_TO_CLOSE[tok.value]
      depths[i] = stack.length
      sides.set(i, 'open')
      if (expected) stack.push({ index: i, close: expected })
      continue
    }
    if (CLOSE_TYPES.has(tok.type)) {
      sides.set(i, 'close')
      let matchPos = -1
      for (let s = stack.length - 1; s >= 0; s--) {
        if (stack[s]!.close === tok.value) {
          matchPos = s
          break
        }
      }
      if (matchPos >= 0) {
        // Any deeper unmatched opens remain unmatched on top; pop to matchPos.
        const openIdx = stack[matchPos]!.index
        stack.splice(matchPos, 1)
        depths[i] = depths[openIdx]!
        pairs.set(openIdx, i)
        pairs.set(i, openIdx)
        matchedPairs.push([openIdx, i])
      } else {
        depths[i] = stack.length
        unmatchedCloses.push(i)
      }
      continue
    }
    depths[i] = stack.length
  }

  const unmatchedOpens = stack.map(entry => entry.index)
  // Sort matched pairs outermost-first (ascending open, descending close) for containment scan.
  matchedPairs.sort((a, b) => a[0] - b[0] || b[1] - a[1])

  return {
    depths,
    pairs,
    unmatchedOpens,
    unmatchedCloses,
    depthAt: (idx: number) => depths[idx] ?? 0,
    pairOf: (idx: number) => pairs.get(idx),
    sideOf: (idx: number) => sides.get(idx),
    enclosingPair(idx: number): [number, number] | null {
      let best: [number, number] | null = null
      for (const [open, close] of matchedPairs) {
        if (open > idx) break
        if (idx > open && idx < close) {
          best = [open, close]
        }
      }
      return best
    },
  }
}

export interface SelectionStep {
  /** Half-open UTF-16 start offset. */
  start: number
  /** Half-open UTF-16 end offset. */
  end: number
  nodeType: ASTNode['type']
  containerKind?: UniformContainer['kind']
}

export interface ASTAncestry {
  offset: number
  /** Ordered outermost-to-innermost AST nodes containing `offset`. */
  chain: ASTNode[]
  /** Innermost AST node containing `offset`. */
  leaf: ASTNode
  /** Enclosing containers outermost-to-innermost in uniform shape. */
  containers: UniformContainer[]
  /**
   * Deduplicated selection-expansion ladder from innermost leaf outward
   * through each enclosing container up to root.
   */
  selectionLadder: SelectionStep[]
}

function containsOffset(node: ASTNode, offset: number): boolean {
  return offset >= node.span.start.offset && offset < node.span.end.offset
}

/**
 * Walk the AST from `root` to the innermost node covering half-open UTF-16
 * `offset`, returning both the enclosing `UniformContainer` chain and a
 * deduplicated innermost-to-outermost `selectionLadder`.
 */
export function ancestryAtOffset(root: ASTNode, offset: number): ASTAncestry | null {
  if (!containsOffset(root, offset)) return null

  const chain: ASTNode[] = [root]
  let current = root

  for (;;) {
    const children = getNodeChildren(current).filter(child => containsOffset(child, offset))
    if (children.length === 0) break
    // Pick the tightest child span containing `offset` (ties go to later child in source order).
    let next = children[0]!
    let bestWidth = next.span.end.offset - next.span.start.offset
    for (let i = 1; i < children.length; i++) {
      const candidate = children[i]!
      const width = candidate.span.end.offset - candidate.span.start.offset
      if (width <= bestWidth) {
        next = candidate
        bestWidth = width
      }
    }
    chain.push(next)
    current = next
  }

  const containers: UniformContainer[] = []
  for (const node of chain) {
    if (isContainerNode(node)) containers.push(asUniformContainer(node))
  }

  const selectionLadder: SelectionStep[] = []
  let lastKey = ''
  for (let i = chain.length - 1; i >= 0; i--) {
    const node = chain[i]!
    const start = node.span.start.offset
    const end = node.span.end.offset
    const key = `${start}:${end}`
    if (key === lastKey) continue
    lastKey = key
    selectionLadder.push({
      start,
      end,
      nodeType: node.type,
      ...(isContainerNode(node) ? { containerKind: asUniformContainer(node).kind } : {}),
    })
  }

  return {
    offset,
    chain,
    leaf: current,
    containers,
    selectionLadder,
  }
}

export interface ContainerTokenEdges {
  openIndex: number
  closeIndex?: number
  openToken: Token
  closeToken?: Token
  /** Enclosing bracket depth of this container (`0` at top level). */
  depth: number
  leftGap?: TokenGapEdge
  rightGap?: TokenGapEdge
}

function findTokenIndexAtOffset(tokens: readonly Token[], startOffset: number): number {
  let lo = 0
  let hi = tokens.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1
    const midStart = tokens[mid]!.span.start.offset
    if (midStart === startOffset) {
      // If multiple zero-width tokens share an offset (e.g. EOF), step to the first non-EOF match.
      let idx = mid
      while (idx > 0 && tokens[idx - 1]!.span.start.offset === startOffset) idx--
      return idx
    }
    if (midStart < startOffset) lo = mid + 1
    else hi = mid - 1
  }
  return -1
}

/**
 * Link a `UniformContainer` back to its lexer open/close tokens, nesting depth,
 * and `leftGap` / `rightGap` edge topology in O(log n).
 */
export function containerTokens(
  container: UniformContainer,
  tokens: readonly Token[],
  bracketIndex: TokenBracketIndex = indexTokenBrackets(tokens),
): ContainerTokenEdges | null {
  const openIndex = findTokenIndexAtOffset(tokens, container.span.start.offset)
  if (openIndex < 0) return null
  const openToken = tokens[openIndex]!
  const closeIndex = bracketIndex.pairOf(openIndex)
  const closeToken = closeIndex !== undefined ? tokens[closeIndex] : undefined
  return {
    openIndex,
    ...(closeIndex !== undefined ? { closeIndex } : {}),
    openToken,
    ...(closeToken ? { closeToken } : {}),
    depth: bracketIndex.depthAt(openIndex),
    ...(openToken.leftGap ? { leftGap: openToken.leftGap } : {}),
    ...(closeToken?.rightGap ? { rightGap: closeToken.rightGap } : {}),
  }
}

export interface IndexedContainer {
  index: number
  container: UniformContainer
  /** Container nesting depth (`0` for top-level containers). */
  depth: number
  /** Index of enclosing parent container in the returned list, or `null` at top level. */
  parentIndex: number | null
  /** Child-ordinal path among sibling containers from outermost to this container. */
  path: number[]
}

/**
 * Collect every container node under `root` in document order as a flat,
 * parent-indexed list of `UniformContainer` views.
 */
export function collectContainers(root: ASTNode): IndexedContainer[] {
  const out: IndexedContainer[] = []
  const childCounts = new Map<number | null, number>()

  const visit = (node: ASTNode, parentIndex: number | null, depth: number, parentPath: number[]): void => {
    let nextParent = parentIndex
    let nextDepth = depth
    let nextPath = parentPath

    if (isContainerNode(node)) {
      const siblingOrdinal = childCounts.get(parentIndex) ?? 0
      childCounts.set(parentIndex, siblingOrdinal + 1)
      const index = out.length
      nextPath = [...parentPath, siblingOrdinal]
      out.push({
        index,
        container: asUniformContainer(node),
        depth,
        parentIndex,
        path: nextPath,
      })
      nextParent = index
      nextDepth = depth + 1
    }

    for (const child of getNodeChildren(node)) {
      visit(child, nextParent, nextDepth, nextPath)
    }
  }

  visit(root, null, 0, [])
  return out
}

export interface ActChainStep {
  operator: Token<'OPERATOR'>
  position: 'prefix' | 'postfix'
  node: OperationNode
}

export interface ActChainView {
  direction: 'prefix' | 'postfix' | 'mixed'
  /** Operators in written order (outermost-first for prefix chains, nearest-first for postfix chains). */
  steps: ActChainStep[]
  /** Innermost non-Operation operand governed by the chain, when present. */
  operand?: ASTNode
  span: Span
}

/**
 * Flatten a nested `OperationNode` spine (`!=name`, `name!=`, `<x>=`, `~*x`)
 * into an ordered list of operator steps and its innermost governed operand.
 */
export function readActChain(node: OperationNode): ActChainView {
  const rawSteps: ActChainStep[] = []
  let curr: ASTNode | undefined = node
  let hasPrefix = false
  let hasPostfix = false

  while (curr && curr.type === 'Operation') {
    const op = curr as OperationNode
    const position: 'prefix' | 'postfix' = op.position === 'postfix' ? 'postfix' : 'prefix'
    if (position === 'postfix') hasPostfix = true
    else hasPrefix = true
    rawSteps.push({ operator: op.operator, position, node: op })
    // Stop peeling when the operation carries its own label/slots rather than wrapping a bare subject chain.
    if (op.operatorLabel || op.frame || op.body || op.scope || op.capsule || op.linePayload) {
      curr = op.subject
      break
    }
    curr = op.subject
  }

  // Postfix operations wrap outward (`(name!) =`), so reverse to present written left-to-right order.
  const steps = hasPostfix && !hasPrefix ? [...rawSteps].reverse() : rawSteps
  const direction = hasPrefix && hasPostfix ? 'mixed' : hasPostfix ? 'postfix' : 'prefix'

  return {
    direction,
    steps,
    ...(curr ? { operand: curr } : {}),
    span: node.span,
  }
}
