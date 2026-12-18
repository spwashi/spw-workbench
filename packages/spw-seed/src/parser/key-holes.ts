/**
 * Key Holes
 *
 * A key written with its colon and no value (`role:` before `]`, `,`, `;`,
 * `>` or the end) reads as a binding owed its value, the way an open `[`
 * reads as owed its `]`. The grammar marks such a binding or parameter with
 * `hole: true` and an empty value placed where the value goes; this pass
 * gathers them for the parse receipt, so a host can offer the open key
 * (`spwashi[29, role:` waiting on a value for `role`) instead of guessing it
 * from text.
 */

import type { ASTNode, Position } from '../types'

/** A key whose value is owed. */
export interface KeyHole {
  /** The key as written (`role`, `"a b"`). */
  key: string
  /** A frame parameter (`spwashi[role:]`) or a binding (`role:`, `<role:>`). */
  kind: 'parameter' | 'binding'
  /** Where the key starts. */
  position: Position
  /** Where the value goes: just after the colon. */
  at: Position
  /** How many containers stand around the key: 0 at the top of the surface. */
  depth: number
}

const CONTAINERS = new Set(['Frame', 'Body', 'Scope', 'Capsule', 'Stream', 'NRange'])
/** A capsule's slots that stand outside its angle brackets: its arms, and the frame and body after it. */
const OUTSIDE_CAPSULE = new Set(['left', 'right', 'frame', 'body'])

/** Every owed key under `root`, in source order. */
export function gatherKeyHoles(root: ASTNode | undefined, source: string): KeyHole[] {
  const found: KeyHole[] = []
  const visit = (value: unknown, depth: number): void => {
    if (!value || typeof value !== 'object') return
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth)
      return
    }
    const node = value as Partial<ASTNode> & Record<string, unknown>
    if (node.hole === true && node.type === 'Parameter' && node.name && node.span) {
      const name = node.name as { value: string, span: { start: Position } }
      found.push({ key: name.value, kind: 'parameter', position: name.span.start, at: node.span.end, depth })
    } else if (node.hole === true && node.type === 'Binding' && node.span) {
      const key = node.key as ASTNode
      found.push({
        key: source.slice(key.span.start.offset, key.span.end.offset),
        kind: 'binding',
        position: key.span.start,
        at: node.span.end,
        depth,
      })
    }
    const inner = typeof node.type === 'string' && CONTAINERS.has(node.type) ? depth + 1 : depth
    for (const [field, child] of Object.entries(node)) {
      if (field === 'span' || field === 'token' || field === 'open' || field === 'close') continue
      visit(child, node.type === 'Capsule' && OUTSIDE_CAPSULE.has(field) ? depth : inner)
    }
  }
  visit(root, 0)
  return found.sort((a, b) => a.position.offset - b.position.offset)
}
