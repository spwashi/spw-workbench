/**
 * Uniform container view, boundary descriptors, and reversible shell turns.
 *
 * Bridges the four AST container shapes (`Capsule.interior`, `Scope.sequence`,
 * `Body.sequence`, and `Frame.content`) behind one read-only contract with
 * ordered children, half-open UTF-16 join spans, and native `Frame` parameter
 * metadata preserved as a derived view.
 *
 * Design boundaries:
 * - Pure syntax facts only: never carries hover, camera, or visit salience.
 * - Static `boundary` descriptors report delimiter side/membrane metadata only;
 *   interactive `aperture` (`open` | `quiet` | `close`), `ChargePacket`,
 *   `forces.charge`, and `boon..honk` valence remain strictly separate.
 * - Reversible shell reversal, explicit permutations (e.g. `3421`), and
 *   explicit typed-hole fills (`&` stays a binding unless targeted) are three
 *   distinct operations that return exact UTF-16 edit spans for round-tripping.
 * - Zero DOM and zero Node imports so dated browser bundles and `.d.ts` files
 *   can expose the exact same shapes.
 */

import type {
  ASTNode,
  BodyNode,
  CapsuleNode,
  ExpressionNode,
  FrameNode,
  ScopeNode,
  SequenceNode,
  Span,
} from '../types'

export type ContainerNode = CapsuleNode | ScopeNode | BodyNode | FrameNode

export type UniformContainerKind = 'capsule' | 'scope' | 'body' | 'frame'

export type ContainerOpenDelimiter = '<' | '(' | '{' | '['
export type ContainerCloseDelimiter = '>' | ')' | '}' | ']'

/**
 * Static delimiter membrane metadata derived solely from brace pair kind.
 * Kept orthogonal to interactive `aperture`, `ChargePacket`, `forces.charge`,
 * and `boon..honk` valence.
 */
export interface ContainerBoundaryDescriptor {
  delimiter: '<>' | '()' | '{}' | '[]'
  slotKind: 'concept' | 'scene' | 'definition' | 'mode'
  openSide: 'inward'
  closeSide: 'outward'
  adhesion: 'projective_conduit' | 'elastic_sleeve' | 'selective_chamber' | 'rigid_collar'
}

export interface ContainerJoinSpan {
  value: string
  span: Span
}

export interface UniformContainer {
  kind: UniformContainerKind
  open: ContainerOpenDelimiter
  close: ContainerCloseDelimiter
  openLabel?: string
  closeLabel?: string
  span: Span
  /** Ordered child AST nodes inside this container, independent of backing field. */
  children: ASTNode[]
  /** Written separator tokens aligned to gaps between `children`. */
  joinSpans: Array<ContainerJoinSpan | undefined>
  /** Trailing separator after the last child, when written. */
  trailingJoin?: ContainerJoinSpan
  /** Derived view preserving native `Frame` parameter/pattern/condition sugar. */
  frameParameters?: FrameNode['content']
  /** Static delimiter-side and membrane metadata. */
  boundary: ContainerBoundaryDescriptor
  /** The underlying untouched AST node. */
  sourceNode: ContainerNode
}

export interface ShellStack {
  /** Concentric single-child container shells, outermost first. */
  shells: UniformContainer[]
  /** Innermost non-container nucleus inside `shells`, when present. */
  nucleus?: ASTNode
  /** Half-open UTF-16 span covering the full peer expression. */
  span: Span
}

export interface PairedShellsView {
  peers: ShellStack[]
  /** Written separators between adjacent peers, e.g. `,` at UTF-16 `[9, 10)`. */
  joinSpans: Array<ContainerJoinSpan | undefined>
  trailingJoin?: ContainerJoinSpan
}

export interface ShellTextEdit {
  /** Half-open UTF-16 start offset in `before`. */
  start: number
  /** Half-open UTF-16 end offset in `before`. */
  end: number
  text: string
}

export interface ShellTransformResult {
  kind: 'reverse' | 'permute' | 'fill'
  before: string
  after: string
  edit: ShellTextEdit
  /** Peer index affected in `before`. */
  peerIndex: number
  /** For `permute`, the 1-indexed inverse permutation that restores `before`. */
  inverse?: number[]
}

export interface ExplicitSpanTarget {
  peerIndex: number
  /** Half-open UTF-16 offset pair `[start, end)` in the exact `source` string. */
  span: { start: number; end: number }
}

export const CONTAINER_BOUNDARIES: Readonly<Record<UniformContainerKind, ContainerBoundaryDescriptor>> = Object.freeze({
  capsule: Object.freeze({
    delimiter: '<>',
    slotKind: 'concept',
    openSide: 'inward',
    closeSide: 'outward',
    adhesion: 'projective_conduit',
  }),
  scope: Object.freeze({
    delimiter: '()',
    slotKind: 'scene',
    openSide: 'inward',
    closeSide: 'outward',
    adhesion: 'elastic_sleeve',
  }),
  body: Object.freeze({
    delimiter: '{}',
    slotKind: 'definition',
    openSide: 'inward',
    closeSide: 'outward',
    adhesion: 'selective_chamber',
  }),
  frame: Object.freeze({
    delimiter: '[]',
    slotKind: 'mode',
    openSide: 'inward',
    closeSide: 'outward',
    adhesion: 'rigid_collar',
  }),
})

export function isContainerNode(node: ASTNode | undefined): node is ContainerNode {
  return Boolean(
    node && (node.type === 'Capsule' || node.type === 'Scope' || node.type === 'Body' || node.type === 'Frame'),
  )
}

function sequenceJoins(seq: SequenceNode): {
  joinSpans: Array<ContainerJoinSpan | undefined>
  trailingJoin?: ContainerJoinSpan
} {
  const joinSpans = (seq.separators ?? []).map(tok =>
    tok ? { value: tok.value, span: tok.span } : undefined,
  )
  const trailingJoin = seq.trailing ? { value: seq.trailing.value, span: seq.trailing.span } : undefined
  return { joinSpans, ...(trailingJoin ? { trailingJoin } : {}) }
}

/**
 * Project any of the four Spw container AST nodes (`Capsule`, `Scope`, `Body`,
 * `Frame`) onto a single uniform view without mutating the AST.
 */
export function asUniformContainer(node: ContainerNode): UniformContainer {
  switch (node.type) {
    case 'Capsule': {
      const children: ASTNode[] = node.interior
        ? node.interior.expressions
        : [
            ...(node.channel ? [node.channel] : []),
            ...(node.frame ? [node.frame] : []),
            ...(node.body ? [node.body] : []),
          ]
      const joins = node.interior
        ? sequenceJoins(node.interior)
        : { joinSpans: new Array<ContainerJoinSpan | undefined>(Math.max(0, children.length - 1)) }
      return {
        kind: 'capsule',
        open: '<',
        close: '>',
        span: node.span,
        children,
        ...joins,
        boundary: CONTAINER_BOUNDARIES.capsule,
        sourceNode: node,
      }
    }
    case 'Scope': {
      const joins = sequenceJoins(node.sequence)
      return {
        kind: 'scope',
        open: '(',
        close: ')',
        ...(node.openLabel ? { openLabel: node.openLabel.value } : {}),
        ...(node.closeLabel ? { closeLabel: node.closeLabel.value } : {}),
        span: node.span,
        children: node.sequence.expressions,
        ...joins,
        boundary: CONTAINER_BOUNDARIES.scope,
        sourceNode: node,
      }
    }
    case 'Body': {
      const joins = sequenceJoins(node.sequence)
      return {
        kind: 'body',
        open: '{',
        close: '}',
        ...(node.openLabel ? { openLabel: node.openLabel.value } : {}),
        ...(node.closeLabel ? { closeLabel: node.closeLabel.value } : {}),
        span: node.span,
        children: node.sequence.expressions,
        ...joins,
        boundary: CONTAINER_BOUNDARIES.body,
        sourceNode: node,
      }
    }
    case 'Frame': {
      const joinSpans = (node.separators ?? []).map(tok =>
        tok ? { value: tok.value, span: tok.span } : undefined,
      )
      const trailingJoin = node.trailing ? { value: node.trailing.value, span: node.trailing.span } : undefined
      return {
        kind: 'frame',
        open: '[',
        close: ']',
        ...(node.openLabel ? { openLabel: node.openLabel.value } : {}),
        ...(node.closeLabel ? { closeLabel: node.closeLabel.value } : {}),
        span: node.span,
        children: node.content,
        joinSpans,
        ...(trailingJoin ? { trailingJoin } : {}),
        frameParameters: node.content,
        boundary: CONTAINER_BOUNDARIES.frame,
        sourceNode: node,
      }
    }
  }
}

function unwrapSingleTerm(node: ASTNode): ASTNode {
  let curr: ASTNode = node
  for (;;) {
    if (curr.type === 'Expression') {
      const expr = curr as ExpressionNode
      if (expr.terms.length === 1 && expr.connectors.length === 0 && !expr.frame && !expr.body && !expr.scope && !expr.capsule) {
        curr = expr.terms[0]!
        continue
      }
    }
    if (curr.type === 'Parameter') {
      const param = curr as { name?: unknown; value?: ASTNode }
      if (!param.name && param.value) {
        curr = param.value
        continue
      }
    }
    return curr
  }
}

/**
 * Walk concentric single-child container shells from outermost to innermost.
 * Stops when a container holds 0 or >1 children, or when a non-container nucleus
 * is reached.
 */
export function readShellStack(expr: ExpressionNode): ShellStack {
  const shells: UniformContainer[] = []
  let curr: ASTNode = unwrapSingleTerm(expr)

  while (isContainerNode(curr)) {
    const view = asUniformContainer(curr)
    shells.push(view)
    if (view.children.length !== 1) {
      return { shells, span: expr.span }
    }
    curr = unwrapSingleTerm(view.children[0]!)
  }

  return { shells, nucleus: curr, span: expr.span }
}

/**
 * Read peer expressions and their written join spans from a `SequenceNode`.
 */
export function readPairedShells(sequence: SequenceNode): PairedShellsView {
  const joins = sequenceJoins(sequence)
  return {
    peers: sequence.expressions.map(readShellStack),
    ...joins,
  }
}

function rewriteWithShellOrder(
  source: string,
  stack: ShellStack,
  orderedShells: readonly UniformContainer[],
): ShellTextEdit | null {
  if (!stack.shells.length) return null
  const outer = stack.shells[0]!
  const innerShell = stack.shells[stack.shells.length - 1]!
  let nucleusText: string
  if (stack.nucleus) {
    nucleusText = source.slice(stack.nucleus.span.start.offset, stack.nucleus.span.end.offset)
  } else if (
    innerShell.children.length === 0 &&
    innerShell.span.end.offset - innerShell.span.start.offset >= 2
  ) {
    // Preserve exact UTF-16 interior bytes when the lexer dropped non-BMP
    // surrogate halves inside an otherwise single-shell nucleus (e.g. `[🌾]`).
    nucleusText = source.slice(innerShell.span.start.offset + 1, innerShell.span.end.offset - 1)
  } else {
    return null
  }
  const opens = orderedShells.map(s => s.open).join('')
  const closes = [...orderedShells].reverse().map(s => s.close).join('')
  return {
    start: outer.span.start.offset,
    end: outer.span.end.offset,
    text: `${opens}${nucleusText}${closes}`,
  }
}

/**
 * Invert a 1-indexed permutation: for `[3, 4, 2, 1]`, returns `[4, 3, 1, 2]`.
 */
export function invertPermutation(permutation: readonly number[]): number[] {
  const inv = new Array<number>(permutation.length)
  for (let i = 0; i < permutation.length; i++) {
    const p = permutation[i]!
    if (!Number.isInteger(p) || p < 1 || p > permutation.length) {
      throw new RangeError(`Invalid permutation entry ${p} for length ${permutation.length}`)
    }
    inv[p - 1] = i + 1
  }
  if (inv.some(v => v === undefined)) {
    throw new RangeError('Permutation must contain each index 1..n exactly once')
  }
  return inv
}

/**
 * Reverse the concentric shell order of one peer while preserving all other
 * peers and join bytes verbatim. Applying twice recovers the exact source.
 */
export function reverseShells(
  source: string,
  sequence: SequenceNode,
  peerIndex: number,
): ShellTransformResult | null {
  const view = readPairedShells(sequence)
  const stack = view.peers[peerIndex]
  if (!stack || stack.shells.length === 0) return null
  const edit = rewriteWithShellOrder(source, stack, [...stack.shells].reverse())
  if (!edit) return null
  const after = source.slice(0, edit.start) + edit.text + source.slice(edit.end)
  return { kind: 'reverse', before: source, after, edit, peerIndex }
}

/**
 * Apply an explicit 1-indexed shell permutation (e.g. `[3, 4, 2, 1]`,
 * distinct from dihedral reversal `[4, 3, 2, 1]`) to one peer.
 */
export function permuteShells(
  source: string,
  sequence: SequenceNode,
  peerIndex: number,
  permutation: readonly number[],
): ShellTransformResult | null {
  const view = readPairedShells(sequence)
  const stack = view.peers[peerIndex]
  if (!stack || stack.shells.length !== permutation.length) return null
  const inverse = invertPermutation(permutation)
  const ordered = permutation.map(idx => stack.shells[idx - 1]!)
  const edit = rewriteWithShellOrder(source, stack, ordered)
  if (!edit) return null
  const after = source.slice(0, edit.start) + edit.text + source.slice(edit.end)
  return { kind: 'permute', before: source, after, edit, peerIndex, inverse }
}

/**
 * Preview an explicit typed-hole fill: replaces only `target.span` with the
 * text at `donor.span` while keeping the donor intact. Leaves `&` as a binding
 * unless a caller explicitly selects it as `target`.
 */
export function fillTypedHole(
  source: string,
  target: ExplicitSpanTarget,
  donor: ExplicitSpanTarget,
): ShellTransformResult | null {
  const { start: ts, end: te } = target.span
  const { start: ds, end: de } = donor.span
  if (
    ts < 0 || te > source.length || ts >= te ||
    ds < 0 || de > source.length || ds >= de
  ) {
    return null
  }
  const donorText = source.slice(ds, de)
  const edit: ShellTextEdit = { start: ts, end: te, text: donorText }
  const after = source.slice(0, ts) + donorText + source.slice(te)
  return { kind: 'fill', before: source, after, edit, peerIndex: target.peerIndex }
}
