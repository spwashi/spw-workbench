/**
 * Parser Output Types
 *
 * Result types for parser operations.
 */

import type {
  Token,
  TokenGap,
  ParseEvent,
  ParseEventCounts,
  ParseEventPolicy,
  SeedNode,
  ASTNodeType,
  Span,
} from '../types'
import type { OpenHole, ParseStop } from '../combinators'
import type { KeyHole } from './key-holes'

export type ParseExpectedRootKind = 'Seed' | 'Expression'

/** Coverage in lexer input coordinates, after dialect preparation, and root validity. */
export interface ParseCompletenessReceipt {
  complete: boolean
  consumed: Span
  remaining: {
    span: Span
    text: string
  }
  expectedRootKind: ParseExpectedRootKind
  actualRootKind?: ASTNodeType
  proseFallback: boolean
  /** Present on a prose fallback or an open hole: where the structured read stopped, and why it could not go on. */
  stop?: ParseStop
  /**
   * Present when brackets had no close of their own and the surface was read
   * as structure with the owed closes supplied: one hole per bracket, in the
   * order they open. Each says where its close is owed: at the end, or before
   * the outer close it ran into (`met`). `complete` is false while any hole
   * stands.
   */
  holes?: OpenHole[]
  /**
   * Present when a key stands with its colon and no value (`role:` before
   * `]`, `,` or the end): one hole per owed value, in source order. The tree
   * holds the binding or parameter with `hole: true` and an empty value.
   * `complete` is false while any key hole stands.
   */
  keyHoles?: KeyHole[]
}

/**
 * Result of a parse operation
 */
export interface ParseOutput<T = SeedNode> {
  success: boolean
  completeness: ParseCompletenessReceipt
  ast?: T
  tokens: Token[]
  gaps: TokenGap[]
  events: ParseEvent[]
  eventPolicy: ParseEventPolicy
  eventCounts: ParseEventCounts
  errors: ParseEvent[]
  warnings: ParseEvent[]
  error?: { message: string, expected?: string[], found?: string }
  duration: number
  lexProfile?: string
  /** Resolved dialect after detection (Spw.b, Spw.l, …). */
  dialect?: string
  /** How dialect was chosen: header | pragma | path | option | default */
  dialectSource?: string
  /** True when newline-as-space (or other) preprocess rewrote the input. */
  dialectPreprocessed?: boolean
  /** Experimental / plan syntax ids cited via =exp[ id: … ] (and known catalog hits). */
  experimentalRefs?: string[]
}
