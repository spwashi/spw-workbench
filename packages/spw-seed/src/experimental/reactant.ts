/**
 * Reactant Reading (experimental, spw.reactant/1)
 *
 * One read of an expression as a reactant: the part a host needs to bring two
 * expressions together (glyph physics read as chemistry). Each mark takes its
 * role from where the parse places it, or, where the parse places it nowhere
 * (prose), from the atoms beside it and the glyph tables; an open bound carries +1
 * and a close −1; a loose mark, a key's colon or an open bound at an edge is
 * a hand free to grip what comes next; and the reader's own verdict, with its
 * bracket and key holes, says how stable the expression is.
 *
 * A host used to work these out itself, counting brackets and guessing at
 * colons; here they come from the same read the parser makes.
 *
 * Keys have affinity: a value whose mode names a key (`developer[role]`)
 * belongs at that key, and a concept that names its open key with `~#`
 * (`<foo:>[~#foo]`) says where a value is aimed. `keyAffinity` reads both.
 */

import { parse } from '../parser'
import type { KeyHole, OpenHole, ParseOutput } from '../parser'
import type { Position, Token, TokenType } from '../types'
import { glyphsOfClass } from './glyphs/classes'

export const REACTANT_SCHEMA = 'spw.reactant/1'

/** What a written atom is: a word, a bound, a particle, a mark, or a key's colon. */
export type ReactantKind = 'matter' | 'open' | 'close' | 'particle' | 'mark' | 'key'

/** Where an atom stands: a mark joins two parts, acts before or after one, or stands alone. */
export type ReactantRole = 'matter' | 'open' | 'close' | 'particle' | 'key' | 'join' | 'prefix' | 'postfix' | 'lone'

export interface ReactantAtom {
  value: string
  kind: ReactantKind
  role: ReactantRole
  position: Position
  /**
   * Where a mark's role came from: `tree` where the parse placed the mark (an
   * operation's operator, an expression's connector, a sequence's separator),
   * `neighbours` where it did not and the atoms beside it decide.
   */
  from?: 'tree' | 'neighbours'
}

export interface ReactantCounts {
  words: number
  /** Marks and keys' colons. */
  marks: number
  opens: number
  closes: number
  particles: number
}

/**
 * The reader's verdict: `read` is one root, whole; `ambiguous` reads whole
 * as more than one root (a resonance); `open` stands as structure with
 * bracket or key holes still owed; `unread` degraded to prose or failed.
 */
export type ReactantVerdict = 'read' | 'ambiguous' | 'open' | 'unread'

export interface Reactant {
  schema: typeof REACTANT_SCHEMA
  source: string
  atoms: ReactantAtom[]
  counts: ReactantCounts
  /** Open bounds less close bounds. */
  charge: number
  /** A loose mark, a key's colon or an open bound at an edge, free to grip what comes next to it. */
  hands: { left: boolean, right: boolean }
  verdict: ReactantVerdict
  /** Brackets left open at the end, outermost first, as the parse receipt names them. */
  holes: OpenHole[]
  /** Keys written with their colon and no value, in source order. */
  keyHoles: KeyHole[]
  /** The closes still owed, innermost first (`]` for `spwashi[29`). */
  owed: string
  /**
   * The keys this expression's own mode names: the bare words in the frame
   * written on it (`role` in `developer[role]`). A value with modes goes only
   * to a key one of them names.
   */
  modes: string[]
  /** The keys its frame names with `~#` (`foo` in `<foo:>[~#foo]`): the key a value is aimed at. */
  named: string[]
}

/** Where a value goes in an expression holding keys open, and what chose it. */
export interface KeyAffinity {
  hole: KeyHole
  /** `mode`: the value's mode names the key; `named`: the holder names it with `~#`; `edge`: the open key nearest the end. */
  by: 'mode' | 'named' | 'edge'
}

const ACTS = new Set(glyphsOfClass('act'))
const JOINS = glyphsOfClass('join')
/** Glyphs that act before a name and join between two parts: `. ~ ^ & @`. */
const BOTH = new Set(JOINS.filter((glyph) => ACTS.has(glyph)))
const JOIN_ONLY = new Set(JOINS.filter((glyph) => !ACTS.has(glyph)))

const SKIP = new Set<TokenType>(['EOF', 'WHITESPACE', 'COMMENT'])
const OPENS = new Set<TokenType>(['CONTAINER_OPEN', 'CAPSULE_OPEN', 'STREAM_OPEN', 'NRANGE_OPEN'])
const CLOSES = new Set<TokenType>(['CONTAINER_CLOSE', 'CAPSULE_CLOSE', 'STREAM_CLOSE', 'NRANGE_CLOSE'])
const PARTICLES = new Set<TokenType>(['PARTICLE', 'APPOSITION', 'ANNOTATION'])
const MARKS = new Set<TokenType>(['OPERATOR', 'CONNECTOR', 'COMMA', 'ARROW', 'DOT', 'SPREAD', 'COMPARISON'])

function kindOf(token: Token): ReactantKind {
  if (OPENS.has(token.type)) return 'open'
  if (CLOSES.has(token.type)) return 'close'
  if (PARTICLES.has(token.type)) return 'particle'
  if (token.type === 'COLON') return 'key'
  if (MARKS.has(token.type)) return 'mark'
  return 'matter'
}

const ends = (atom?: ReactantAtom) =>
  Boolean(atom && (atom.kind === 'matter' || atom.kind === 'close' || atom.kind === 'particle' || atom.role === 'postfix'))
const starts = (atom?: ReactantAtom) => Boolean(atom && (atom.kind === 'matter' || atom.kind === 'open' || atom.kind === 'particle'))

/** Slots that give a prefix mark something to act on. */
const OPERANDS = ['subject', 'operatorLabel', 'modifiers', 'frame', 'body', 'scope', 'capsule', 'linePayload', 'observer'] as const

/**
 * The roles the parse tree gives its marks, by source offset: an operation's
 * operator acts after its subject (`x%`), before what it holds (`%x`,
 * `%[a]`), or alone (`%`, and the `%` of `x %`, which reads as its own
 * root); an expression's connectors and the separators of a sequence or a
 * frame join.
 */
function treeRoles(node: unknown, roles: Map<number, ReactantRole>): Map<number, ReactantRole> {
  if (Array.isArray(node)) {
    for (const each of node) treeRoles(each, roles)
    return roles
  }
  if (!node || typeof node !== 'object') return roles
  const loose = node as Loose
  const at = (token: unknown, role: ReactantRole) => {
    const offset = (token as Token | undefined)?.span?.start.offset
    if (offset !== undefined && !roles.has(offset)) roles.set(offset, role)
  }
  if (loose.type === 'Operation') {
    const role: ReactantRole = loose.position === 'postfix'
      ? 'postfix'
      : OPERANDS.some((slot) => loose[slot] !== undefined) ? 'prefix' : 'lone'
    at(loose.operator, role)
  }
  if (loose.type === 'Expression') for (const connector of (loose.connectors ?? []) as unknown[]) at(connector, 'join')
  if (Array.isArray(loose.separators)) {
    for (const separator of loose.separators as unknown[]) at(separator, 'join')
    at(loose.trailing, 'lone')
  }
  for (const [field, value] of Object.entries(loose)) {
    if (field === 'span' || field === 'meta') continue
    if (value && typeof value === 'object') treeRoles(value, roles)
  }
  return roles
}

function rolesOf(atoms: ReactantAtom[], tree: Map<number, ReactantRole>): void {
  atoms.forEach((atom, index) => {
    if (atom.kind !== 'mark') return
    const placed = tree.get(atom.position.offset)
    if (placed) {
      atom.role = placed
      atom.from = 'tree'
      return
    }
    atom.from = 'neighbours'
    const before = atoms[index - 1]
    const after = atoms[index + 1]
    if (JOIN_ONLY.has(atom.value) || atom.value === ',') atom.role = 'join'
    else if (BOTH.has(atom.value) && ends(before) && starts(after)) atom.role = 'join'
    else if (ends(before)) atom.role = 'postfix'
    else if (after) atom.role = 'prefix'
  })
}

/** One expression as a reactant, or null where the source holds nothing to read. */
export function readReactant(source: string): Reactant | null {
  const text = source.trim()
  if (!text) return null
  let read: ParseOutput
  try {
    read = parse(text, { eventPolicy: 'none' })
  } catch {
    return null
  }
  const tokens: readonly Token[] = read.tokens
  const atoms: ReactantAtom[] = tokens
    .filter((token) => !SKIP.has(token.type))
    .map((token) => {
      const kind = kindOf(token)
      return { value: token.value, kind, role: kind === 'mark' ? 'lone' : kind, position: token.span.start }
    })
  if (!atoms.length) return null
  rolesOf(atoms, treeRoles(read.ast, new Map()))

  const count = (kind: ReactantKind) => atoms.filter((atom) => atom.kind === kind).length
  const counts: ReactantCounts = {
    words: count('matter'),
    marks: count('mark') + count('key'),
    opens: count('open'),
    closes: count('close'),
    particles: count('particle'),
  }
  const charge = counts.opens - counts.closes
  const first = atoms[0]!
  const last = atoms[atoms.length - 1]!
  const marksOnly = atoms.every((atom) => atom.kind === 'mark' && atom.role !== 'join')
  const left = marksOnly || first.role === 'join' || first.kind === 'close' || ((first.role === 'prefix' || first.role === 'lone') && BOTH.has(first.value))
  const right = marksOnly || last.kind === 'key' || last.role === 'join' || last.role === 'prefix' || last.role === 'lone' || charge > 0

  const receipt = read.completeness
  const holes = receipt.holes ?? []
  const keyHoles = receipt.keyHoles ?? []
  const root = read.ast?.expression as { type?: string, expressions?: unknown[] } | undefined
  let verdict: ReactantVerdict = 'unread'
  if (receipt.proseFallback || read.errors.length || root?.type !== 'Sequence') verdict = 'unread'
  else if (holes.length || keyHoles.length) verdict = 'open'
  else if (receipt.complete) verdict = (root.expressions?.length ?? 0) === 1 ? 'read' : 'ambiguous'

  const own = ownFrame(root)
  return {
    schema: REACTANT_SCHEMA,
    source: text,
    atoms,
    counts,
    charge,
    hands: { left, right },
    verdict,
    holes,
    keyHoles,
    owed: holes.map((hole) => hole.close).reverse().join(''),
    modes: own.modes,
    named: own.named,
  }
}

type Loose = { type?: string, [field: string]: unknown }

/** The bare words and `~#` names in the frame written on a single expression's head. */
function ownFrame(root: Loose | undefined): { modes: string[], named: string[] } {
  const modes: string[] = []
  const named: string[] = []
  const expressions = (root?.expressions ?? []) as Loose[]
  if (expressions.length !== 1) return { modes, named }
  // The parse keeps the frame of an operation's head (`developer[team]~`,
  // `~developer[team]`) on the operation, not on the expression around it.
  const expression = expressions[0]!
  const terms = (expression.terms ?? []) as Loose[]
  const head = terms.length === 1 && terms[0]!.type === 'Operation' ? terms[0] : undefined
  const frame = (expression.frame ?? head?.frame) as Loose | undefined
  for (const parameter of (frame?.content ?? []) as Loose[]) {
    if (parameter.name) continue
    const value = parameter.value as Loose | undefined
    const terms = (value?.type === 'Expression' ? value.terms : [value]) as Loose[]
    if (terms.length !== 1 || (value?.type === 'Expression' && (value.connectors as unknown[]).length)) continue
    const term = terms[0]!
    if (term.type === 'Identifier') modes.push((term.token as Token).value)
    else if (term.type === 'Annotation') named.push((term.name as Token).value)
  }
  return { modes, named }
}

/**
 * The key a value goes to in an expression holding keys open, or null where
 * it has no place there. A value whose mode names keys (`developer[role]`)
 * goes only to one of them, so `developer[team]` does not fill `role:`. A
 * bare value goes to the key the holder names with `~#` if one is open, and
 * otherwise to the open key nearest the end.
 */
export function keyAffinity(value: Reactant, holder: Reactant): KeyAffinity | null {
  const open = holder.keyHoles
  if (!open.length) return null
  if (value.modes.length) {
    const hole = open.find((each) => value.modes.includes(each.key))
    return hole ? { hole, by: 'mode' } : null
  }
  const named = open.find((each) => holder.named.includes(each.key))
  if (named) return { hole: named, by: 'named' }
  return { hole: open[open.length - 1]!, by: 'edge' }
}
