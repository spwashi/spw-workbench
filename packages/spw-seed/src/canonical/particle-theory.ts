/**
 * Particle Theory — Lattice Runs, Couplets, Stances, Hazards, & Shannon Ecology
 *
 * Keeps the portable seed word-mindful: zero hardcoded domain or genre names.
 * Operates strictly on the `⟨stance⟩#⟨aim⟩name` lattice (`anchor` `#>` ·
 * `lens` `#:` · `focus` `#!` · `field` `~#` · `reading` `~#(...)`), AST
 * adjacency/containment, and information theory (`bits` entropy, `lift` PMI,
 * and emergent `#:lens #!focus` signature clusters).
 *
 * @spw:portable:seed - Zero DOM, fs, or runtime dependencies
 */

import { parse } from '../parser'
import type { ASTNode } from '../types/ast'
import type { ExpressionNode, OperationNode, ParticleNode, SeedNode, SequenceNode } from '../types/ast/nodes'
import type { Token } from '../types/token'
import { PARTICLE_AIM_NAMES, particleMix, type ParticleAimGlyph, type ParticleAimName } from './particles'
import { facet, formatSpwCard, type SpwCardPart } from './spw-card'

export const PARTICLE_FIELD_SCHEMA = 'spw.particles/1' as const
export const PARTICLE_ECOLOGY_SCHEMA = 'spw.particle.ecology/1' as const

/** Placement of a particle run within its surface. */
export type ParticleSlot = 'header' | 'frame_head' | 'body' | 'tail'

/** Prefix operator entering the `#` resonance plane (`⟨stance⟩#...`). */
export type ParticleStance = '' | '~' | '$' | '=' | '@' | '?' | '^' | '!' | '&' | '*' | '%'

export interface StanceMark {
  stance: ParticleStance
  aim: ParticleAimGlyph | 'field' | 'reading' | 'tag'
  name: string
  raw: string
  line: number
  column: number
}

/** Paired `#:lens #!focus` couplet, plus any adjacent `~#lens(...)` reading on the same line/run. */
export interface ParticleCouplet {
  lens: string
  focus: string
  reading: string | null
  slot: ParticleSlot
  line: number
}

export interface ParticleRun {
  particles: Array<{
    aim: ParticleAimGlyph
    role: ParticleAimName
    name: string
    line: number
    column: number
  }>
  slot: ParticleSlot
  /** Forward-bound AST node (`null` when trailing at end of sequence). */
  boundKind: string | null
  boundLabel: string | null
  boundLine: number | null
  /** Enclosing frame/container label when the run sits inside `{ ... }`. */
  enclosingLabel: string | null
  enclosingLine: number | null
  couplets: ParticleCouplet[]
}

export type ParticleHazardKind =
  | 'duplicate_anchor'
  | 'unbound_particle'
  | 'digit_particle'
  | 'unpaired_focus'

export interface ParticleHazard {
  kind: ParticleHazardKind
  raw: string
  line: number
  column: number
  detail: string
}

export interface ParticleFieldReport {
  schema: typeof PARTICLE_FIELD_SCHEMA
  uri: string
  counts: {
    anchor: number
    lens: number
    focus: number
    field: number
    reading: number
    tag: number
    exoticStance: number
  }
  runs: ParticleRun[]
  couplets: ParticleCouplet[]
  stances: StanceMark[]
  hazards: ParticleHazard[]
  /** Compact `lens=focus` signature sorted from header + frame_head couplets. */
  signature: string[]
}

export interface LensValueMetrics {
  lens: string
  uses: number
  files: number
  distinctFocuses: number
  /** Shannon entropy H(focus | lens) in bits. */
  bits: number
  topFocus: string | null
  topShare: number
  bySlot: Record<ParticleSlot, { uses: number; bits: number }>
}

export interface ParticleLiftEdge {
  left: string
  right: string
  coFiles: number
  lift: number
}

export interface EmergentSignatureCluster {
  signature: string[]
  surfaceCount: number
  uris: string[]
}

export interface CorpusParticleEcology {
  schema: typeof PARTICLE_ECOLOGY_SCHEMA
  surfaceCount: number
  totals: {
    anchor: number
    lens: number
    focus: number
    field: number
    reading: number
    hazards: number
  }
  lenses: LensValueMetrics[]
  liftEdges: ParticleLiftEdge[]
  clusters: EmergentSignatureCluster[]
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000
}

function shannonBits(counts: Iterable<number>): number {
  let total = 0
  const list: number[] = []
  for (const c of counts) {
    if (c > 0) {
      list.push(c)
      total += c
    }
  }
  if (total <= 0 || list.length <= 1) return 0
  let h = 0
  for (const c of list) {
    const p = c / total
    h -= p * Math.log2(p)
  }
  return round3(h)
}

function unquoteLabel(raw: string): string {
  return raw.replace(/^["'`]|["'`]$/g, '')
}

function extractOperationFrameText(op: OperationNode): string {
  if (op.frame && op.frame.content.length > 0) {
    const arg = op.frame.content[0]!
    if ('token' in arg && arg.token) return `[${arg.token.value}]`
    if (arg.type === 'Parameter') {
      if (arg.name) return `[${arg.name.value}]`
      if ('token' in arg.value && arg.value.token) return `[${arg.value.token.value}]`
      if (arg.value.type === 'Reference' && arg.value.raw) return `[@${arg.value.raw}]`
      if (arg.value.type === 'Expression' && arg.value.terms[0] && 'token' in arg.value.terms[0] && arg.value.terms[0].token) {
        return `[${arg.value.terms[0].token.value}]`
      }
    }
    if (arg.type === 'Reference' && arg.raw) return `[@${arg.raw}]`
  }
  if (op.subject) {
    if ('token' in op.subject && op.subject.token) return op.subject.token.value
    if (op.subject.type === 'Capsule' && op.subject.tag) return `<${op.subject.tag.value}>`
  }
  if (op.linePayload?.text) {
    const head = unquoteLabel(op.linePayload.text.trim().split(/\s+/)[0] ?? '')
    if (head) return `[${head}]`
  }
  return ''
}

function describeTargetNode(node: ASTNode | null): { kind: string | null; label: string | null; line: number | null } {
  if (!node) return { kind: null, label: null, line: null }
  const line = node.span?.start?.line ?? null
  if (node.type === 'Expression') {
    const first = (node as ExpressionNode).terms[0]
    if (first) return describeTargetNode(first)
    return { kind: 'Expression', label: null, line }
  }
  if (node.type === 'Operation') {
    const op = node as OperationNode
    const opSig = op.operator.value
    const mod = op.operatorLabel?.value ?? op.modifiers?.modifiers.map((m) => m.value).join('.') ?? ''
    const framePart = extractOperationFrameText(op)
    return {
      kind: 'Operation',
      label: `${opSig}${mod}${framePart}`,
      line,
    }
  }
  return { kind: node.type, label: null, line }
}

function isBoundarylessOp(node: ASTNode | undefined): boolean {
  if (!node || node.type !== 'Operation') return false
  const op = node as OperationNode
  return !op.frame && !op.body && !op.subject && !op.linePayload
}

function isMarkItem(item: ASTNode): boolean {
  if (item.type === 'Expression') {
    const expr = item as ExpressionNode
    if (expr.terms.length > 0 && expr.terms[0]!.type === 'Particle') return true
    return isBoundarylessOp(expr.terms[0])
  }
  if (item.type === 'ProseChunk') {
    return ((item as { text?: string }).text ?? '').trim() === ''
  }
  return isBoundarylessOp(item)
}

function particlesInItem(item: ASTNode): ParticleNode[] {
  if (item.type !== 'Expression') return []
  return (item as ExpressionNode).terms.filter((t): t is ParticleNode => t.type === 'Particle')
}

function appositionReadingsByLine(tokens: readonly Token[]): Map<number, string[]> {
  const byLine = new Map<number, string[]>()
  for (const tok of tokens) {
    if (tok.type !== 'APPOSITION') continue
    const openIdx = tok.value.indexOf('(')
    const body = openIdx >= 0 && tok.value.endsWith(')')
      ? tok.value.slice(openIdx + 1, -1).trim()
      : ''
    if (!body) continue
    const line = tok.span.start.line
    const list = byLine.get(line) ?? []
    list.push(body)
    byLine.set(line, list)
  }
  return byLine
}

function extractCouplets(
  particles: readonly ParticleNode[],
  slot: ParticleSlot,
  readingsByLine: ReadonlyMap<number, string[]>,
): { couplets: ParticleCouplet[]; unpairedFocuses: ParticleNode[] } {
  const couplets: ParticleCouplet[] = []
  const unpairedFocuses: ParticleNode[] = []
  let pendingLens: ParticleNode | null = null

  for (const p of particles) {
    if (p.aim === ':') {
      pendingLens = p
      continue
    }
    if (p.aim === '!') {
      if (pendingLens) {
        const readings = readingsByLine.get(p.span.start.line) ?? readingsByLine.get(pendingLens.span.start.line)
        couplets.push({
          lens: pendingLens.name.value,
          focus: p.name.value,
          reading: readings?.[0] ?? null,
          slot,
          line: pendingLens.span.start.line,
        })
        pendingLens = null
      } else {
        unpairedFocuses.push(p)
      }
    }
  }

  return { couplets, unpairedFocuses }
}

interface EnclosingContext {
  isRootSequence: boolean
  enclosingLabel: string | null
  enclosingLine: number | null
}

function walkRuns(
  node: unknown,
  ctx: EnclosingContext,
  readingsByLine: ReadonlyMap<number, string[]>,
  runs: ParticleRun[],
  unpairedOut: ParticleNode[],
): void {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const child of node) walkRuns(child, ctx, readingsByLine, runs, unpairedOut)
    return
  }

  const typed = node as ASTNode & Record<string, unknown>

  if (typed.type === 'Sequence' || typed.type === 'Prose') {
    const items: readonly ASTNode[] =
      typed.type === 'Sequence'
        ? (typed as unknown as SequenceNode).expressions
        : ((typed as unknown as { chunks: ASTNode[] }).chunks ?? [])

    let seenNonMark = false
    let index = 0
    while (index < items.length) {
      const firstParticles = particlesInItem(items[index]!)
      if (firstParticles.length === 0) {
        if (!isMarkItem(items[index]!)) seenNonMark = true
        index += 1
        continue
      }

      // Coalesce consecutive particle-led items into one logical particle run
      const runParticles: ParticleNode[] = [...firstParticles]
      let cursor = index + 1
      while (cursor < items.length) {
        const more = particlesInItem(items[cursor]!)
        if (more.length > 0) {
          runParticles.push(...more)
          cursor += 1
          continue
        }
        if (isMarkItem(items[cursor]!)) {
          cursor += 1
          continue
        }
        break
      }

      const boundNode = cursor < items.length ? items[cursor]! : null
      const slot: ParticleSlot =
        boundNode === null
          ? 'tail'
          : !seenNonMark && ctx.isRootSequence
            ? 'header'
            : !seenNonMark && ctx.enclosingLabel !== null
              ? 'frame_head'
              : 'body'

      const targetInfo = describeTargetNode(boundNode)
      const { couplets, unpairedFocuses } = extractCouplets(runParticles, slot, readingsByLine)
      unpairedOut.push(...unpairedFocuses)

      runs.push({
        particles: runParticles.map((p) => ({
          aim: p.aim,
          role: PARTICLE_AIM_NAMES[p.aim],
          name: p.name.value,
          line: p.span.start.line,
          column: p.span.start.column,
        })),
        slot,
        boundKind: targetInfo.kind,
        boundLabel: targetInfo.label,
        boundLine: targetInfo.line,
        enclosingLabel: ctx.enclosingLabel,
        enclosingLine: ctx.enclosingLine,
        couplets,
      })

      index = cursor
    }

    for (const item of items) {
      walkChildScopes(item, ctx, readingsByLine, runs, unpairedOut)
    }
    return
  }

  walkChildScopes(typed, ctx, readingsByLine, runs, unpairedOut)
}

function walkChildScopes(
  node: ASTNode,
  ctx: EnclosingContext,
  readingsByLine: ReadonlyMap<number, string[]>,
  runs: ParticleRun[],
  unpairedOut: ParticleNode[],
): void {
  let nextCtx = ctx
  if (node.type === 'Operation') {
    const desc = describeTargetNode(node)
    nextCtx = {
      isRootSequence: false,
      enclosingLabel: desc.label,
      enclosingLine: desc.line,
    }
  } else if (node.type === 'Seed') {
    walkRuns((node as unknown as SeedNode).expression, { isRootSequence: true, enclosingLabel: null, enclosingLine: null }, readingsByLine, runs, unpairedOut)
    return
  }

  const rec = node as unknown as Record<string, unknown>
  for (const key of Object.keys(rec)) {
    if (key === 'span' || key === 'token' || key === 'expressions' || key === 'chunks') continue
    const child = rec[key]
    if (child && typeof child === 'object') {
      walkRuns(child, { ...nextCtx, isRootSequence: false }, readingsByLine, runs, unpairedOut)
    }
  }
}

const STANCE_OPERATORS = new Set<string>(['~', '$', '=', '@', '?', '^', '!', '&', '*', '%'])

function scanStancesAndDigitHazards(
  tokens: readonly Token[],
): { stances: StanceMark[]; tagCount: number; exoticCount: number; digitHazards: ParticleHazard[] } {
  const sig = tokens.filter((t) => t.type !== 'WHITESPACE' && t.type !== 'COMMENT' && t.type !== 'EOF')
  const stances: StanceMark[] = []
  const digitHazards: ParticleHazard[] = []
  let tagCount = 0
  let exoticCount = 0

  for (let i = 0; i < sig.length; i += 1) {
    const tok = sig[i]!
    const prev = i > 0 ? sig[i - 1] : undefined
    const tightPrev =
      prev !== undefined
      && prev.span.end.offset === tok.span.start.offset
      && prev.type === 'OPERATOR'
      && STANCE_OPERATORS.has(prev.value)

    if (tok.type === 'PARTICLE') {
      const aim = (tok.kind ?? tok.value[1]) as ParticleAimGlyph
      const stance = (tightPrev ? prev!.value : '') as ParticleStance
      if (stance) exoticCount += 1
      stances.push({
        stance,
        aim,
        name: tok.value.slice(2),
        raw: `${stance}${tok.value}`,
        line: (tightPrev ? prev! : tok).span.start.line,
        column: (tightPrev ? prev! : tok).span.start.column,
      })
      continue
    }

    if (tok.type === 'ANNOTATION' && tok.value.startsWith('~#')) {
      stances.push({
        stance: '~',
        aim: 'field',
        name: tok.value.slice(2),
        raw: tok.value,
        line: tok.span.start.line,
        column: tok.span.start.column,
      })
      continue
    }

    if (tok.type === 'APPOSITION') {
      const openIdx = tok.value.indexOf('(')
      const name = openIdx > 2 ? tok.value.slice(2, openIdx) : ''
      stances.push({
        stance: '~',
        aim: 'reading',
        name,
        raw: tok.value,
        line: tok.span.start.line,
        column: tok.span.start.column,
      })
      continue
    }

    // Exotic stance + #tag or bare #tag: e.g. $#e, =#p, #topic
    if (tok.type === 'OPERATOR' && tok.value === '#') {
      const next = sig[i + 1]
      const tightNext = next !== undefined && tok.span.end.offset === next.span.start.offset
      const stance = (tightPrev ? prev!.value : '') as ParticleStance

      if (tightNext && next!.type === 'IDENTIFIER') {
        if (stance) exoticCount += 1
        else tagCount += 1
        stances.push({
          stance,
          aim: 'tag',
          name: next!.value,
          raw: `${stance}#${next!.value}`,
          line: (tightPrev ? prev! : tok).span.start.line,
          column: (tightPrev ? prev! : tok).span.start.column,
        })
        continue
      }

      // Detect digit-led particle hazards: `#>` / `#:` / `#!` immediately followed by NUMBER
      if (
        tightNext
        && (next!.value === '>' || next!.value === ':' || next!.value === '!')
        && sig[i + 2]
        && next!.span.end.offset === sig[i + 2]!.span.start.offset
        && sig[i + 2]!.type === 'NUMBER'
      ) {
        const raw = `#${next!.value}${sig[i + 2]!.value}`
        digitHazards.push({
          kind: 'digit_particle',
          raw,
          line: tok.span.start.line,
          column: tok.span.start.column,
          detail: `${raw} starts with a digit after #${next!.value}, so the lexer does not form a PARTICLE token; start particle names with a letter or underscore`,
        })
      }
    }
  }

  return { stances, tagCount, exoticCount, digitHazards }
}

/**
 * Analyze the complete particle lattice of a single Spw surface from its parse/tokens.
 */
export function analyzeParticleField(
  source: string,
  options: { uri?: string; parsed?: ReturnType<typeof parse> | null } = {},
): ParticleFieldReport {
  const uri = options.uri ?? '<memory>'
  const parsed = options.parsed ?? parse(source, { eventPolicy: 'diagnostics', path: uri.startsWith('<') ? undefined : uri })
  const tokens = parsed.tokens
  const mix = particleMix(parsed.ast ?? null, source, tokens)
  const readingsByLine = appositionReadingsByLine(tokens)

  const runs: ParticleRun[] = []
  const unpairedFocuses: ParticleNode[] = []
  if (parsed.ast) {
    walkRuns(
      parsed.ast,
      { isRootSequence: true, enclosingLabel: null, enclosingLine: null },
      readingsByLine,
      runs,
      unpairedFocuses,
    )
    runs.sort(
      (a, b) =>
        (a.particles[0]?.line ?? 0) - (b.particles[0]?.line ?? 0)
        || (a.particles[0]?.column ?? 0) - (b.particles[0]?.column ?? 0),
    )
  }

  const { stances, tagCount, exoticCount, digitHazards } = scanStancesAndDigitHazards(tokens)
  const hazards: ParticleHazard[] = [...digitHazards]

  // Duplicate anchor detection (`first_wins` silence breaker)
  const seenAnchors = new Map<string, number>()
  for (const run of runs) {
    for (const p of run.particles) {
      if (p.aim === '>') {
        const firstLine = seenAnchors.get(p.name)
        if (firstLine !== undefined) {
          hazards.push({
            kind: 'duplicate_anchor',
            raw: `#>${p.name}`,
            line: p.line,
            column: p.column,
            detail: `duplicate anchor #>${p.name} (first declared on line ${firstLine}; fragment resolution keeps the first)`,
          })
        } else {
          seenAnchors.set(p.name, p.line)
        }
      }
    }

    if (run.slot === 'tail') {
      const head = run.particles[0]!
      hazards.push({
        kind: 'unbound_particle',
        raw: `#${head.aim}${head.name}`,
        line: head.line,
        column: head.column,
        detail: `trailing particle run at line ${head.line} has no following expression to bind`,
      })
    }
  }

  for (const uf of unpairedFocuses) {
    hazards.push({
      kind: 'unpaired_focus',
      raw: `#!${uf.name.value}`,
      line: uf.span.start.line,
      column: uf.span.start.column,
      detail: `focus particle #!${uf.name.value} has no preceding #:lens in its run`,
    })
  }

  const couplets = runs.flatMap((r) => r.couplets)
  const signature = [
    ...new Set(
      couplets
        .filter((c) => c.slot === 'header' || c.slot === 'frame_head')
        .map((c) => `${c.lens}=${c.focus}`),
    ),
  ].sort()

  return {
    schema: PARTICLE_FIELD_SCHEMA,
    uri,
    counts: {
      anchor: mix.deixis,
      lens: mix.case,
      focus: mix.mood,
      field: mix.aspect,
      reading: mix.reading ?? 0,
      tag: tagCount,
      exoticStance: exoticCount,
    },
    runs,
    couplets,
    stances,
    hazards,
    signature,
  }
}

/**
 * Compute Shannon information value (`bits`), PMI `lift` co-occurrence, and
 * emergent `#:lens #!focus` signature clusters across a collection of surfaces.
 */
export function analyzeCorpusParticles(
  fields: readonly ParticleFieldReport[],
): CorpusParticleEcology {
  const surfaceCount = fields.length
  let totalAnchor = 0
  let totalLens = 0
  let totalFocus = 0
  let totalField = 0
  let totalReading = 0
  let totalHazards = 0

  interface LensAccumulator {
    uses: number
    files: Set<string>
    focusCounts: Map<string, number>
    slotFocusCounts: Record<ParticleSlot, { uses: number; focusCounts: Map<string, number> }>
  }

  const byLens = new Map<string, LensAccumulator>()
  const particleFiles = new Map<string, Set<string>>()
  const signatureBuckets = new Map<string, { signature: string[]; uris: string[] }>()

  const ensureLens = (name: string): LensAccumulator => {
    let acc = byLens.get(name)
    if (!acc) {
      acc = {
        uses: 0,
        files: new Set(),
        focusCounts: new Map(),
        slotFocusCounts: {
          header: { uses: 0, focusCounts: new Map() },
          frame_head: { uses: 0, focusCounts: new Map() },
          body: { uses: 0, focusCounts: new Map() },
          tail: { uses: 0, focusCounts: new Map() },
        },
      }
      byLens.set(name, acc)
    }
    return acc
  }

  for (const f of fields) {
    totalAnchor += f.counts.anchor
    totalLens += f.counts.lens
    totalFocus += f.counts.focus
    totalField += f.counts.field
    totalReading += f.counts.reading
    totalHazards += f.hazards.length

    for (const c of f.couplets) {
      const acc = ensureLens(c.lens)
      acc.uses += 1
      acc.files.add(f.uri)
      acc.focusCounts.set(c.focus, (acc.focusCounts.get(c.focus) ?? 0) + 1)
      const slotBucket = acc.slotFocusCounts[c.slot]
      slotBucket.uses += 1
      slotBucket.focusCounts.set(c.focus, (slotBucket.focusCounts.get(c.focus) ?? 0) + 1)

      const pairToken = `#:${c.lens} #!${c.focus}`
      let fset = particleFiles.get(pairToken)
      if (!fset) {
        fset = new Set()
        particleFiles.set(pairToken, fset)
      }
      fset.add(f.uri)
    }

    // Count standalone #:lens without a focus too
    for (const r of f.runs) {
      for (const p of r.particles) {
        if (p.aim === ':') {
          const acc = ensureLens(p.name)
          acc.files.add(f.uri)
          if (acc.uses === 0) acc.uses += 1
        }
      }
    }

    if (f.signature.length > 0) {
      const key = f.signature.join(' ; ')
      const bucket = signatureBuckets.get(key) ?? { signature: f.signature, uris: [] }
      bucket.uris.push(f.uri)
      signatureBuckets.set(key, bucket)
    }
  }

  const lenses: LensValueMetrics[] = [...byLens.entries()]
    .map(([lens, acc]) => {
      const sortedFocuses = [...acc.focusCounts.entries()].sort((a, b) => b[1] - a[1])
      const top = sortedFocuses[0]
      const focusTotal = sortedFocuses.reduce((s, [, n]) => s + n, 0)
      return {
        lens,
        uses: acc.uses,
        files: acc.files.size,
        distinctFocuses: acc.focusCounts.size,
        bits: shannonBits(acc.focusCounts.values()),
        topFocus: top?.[0] ?? null,
        topShare: top && focusTotal > 0 ? round3(top[1] / focusTotal) : 0,
        bySlot: {
          header: { uses: acc.slotFocusCounts.header.uses, bits: shannonBits(acc.slotFocusCounts.header.focusCounts.values()) },
          frame_head: { uses: acc.slotFocusCounts.frame_head.uses, bits: shannonBits(acc.slotFocusCounts.frame_head.focusCounts.values()) },
          body: { uses: acc.slotFocusCounts.body.uses, bits: shannonBits(acc.slotFocusCounts.body.focusCounts.values()) },
          tail: { uses: acc.slotFocusCounts.tail.uses, bits: shannonBits(acc.slotFocusCounts.tail.focusCounts.values()) },
        },
      }
    })
    .sort((a, b) => b.bits - a.bits || b.uses - a.uses)

  // Compute PMI lift across recurring couplet pairs
  const liftEdges: ParticleLiftEdge[] = []
  if (surfaceCount >= 2) {
    const frequent = [...particleFiles.entries()].filter(([, set]) => set.size >= 2)
    for (let i = 0; i < frequent.length; i += 1) {
      const [left, leftSet] = frequent[i]!
      for (let j = i + 1; j < frequent.length; j += 1) {
        const [right, rightSet] = frequent[j]!
        let coFiles = 0
        for (const u of leftSet) {
          if (rightSet.has(u)) coFiles += 1
        }
        if (coFiles < 2) continue
        const pCo = coFiles / surfaceCount
        const pL = leftSet.size / surfaceCount
        const pR = rightSet.size / surfaceCount
        const lift = round3(pCo / (pL * pR))
        if (lift > 1.05) {
          liftEdges.push({ left, right, coFiles, lift })
        }
      }
    }
    liftEdges.sort((a, b) => b.lift - a.lift || b.coFiles - a.coFiles)
  }

  const clusters: EmergentSignatureCluster[] = [...signatureBuckets.values()]
    .filter((b) => b.uris.length >= 1)
    .map((b) => ({
      signature: b.signature,
      surfaceCount: b.uris.length,
      uris: b.uris.slice(0, 12),
    }))
    .sort((a, b) => b.surfaceCount - a.surfaceCount)

  return {
    schema: PARTICLE_ECOLOGY_SCHEMA,
    surfaceCount,
    totals: {
      anchor: totalAnchor,
      lens: totalLens,
      focus: totalFocus,
      field: totalField,
      reading: totalReading,
      hazards: totalHazards,
    },
    lenses,
    liftEdges: liftEdges.slice(0, 24),
    clusters: clusters.slice(0, 16),
  }
}

/** Render a single surface's ParticleFieldReport as a 0-error parseable Spw card. */
export function formatParticleFieldSpw(report: ParticleFieldReport): string {
  const coupletStrings = report.couplets
    .slice(0, 20)
    .map((c) => `${c.slot}: #:${c.lens} #!${c.focus}${c.reading ? ` (${c.reading})` : ''}`)
  const hazardStrings = report.hazards
    .slice(0, 16)
    .map((h) => `L${h.line} ${h.kind}: ${h.detail}`)
  const runParts: SpwCardPart[] = report.runs.slice(0, 12).map((r, idx) =>
    facet.group(`run_${idx}`, [
      facet.atom('slot', r.slot),
      facet.list(
        'marks',
        r.particles.map((p) => `#${p.aim}${p.name}`),
      ),
      facet.str('bound', r.boundLabel ?? r.boundKind ?? '_'),
      facet.str('enclosing', r.enclosingLabel ?? '_'),
    ]),
  )

  return formatSpwCard('particle_field', [
    facet.atom('schema', report.schema),
    facet.path('uri', report.uri),
    facet.group('counts', [
      facet.atom('anchor', report.counts.anchor),
      facet.atom('lens', report.counts.lens),
      facet.atom('focus', report.counts.focus),
      facet.atom('field', report.counts.field),
      facet.atom('reading', report.counts.reading),
      facet.atom('tag', report.counts.tag),
      facet.atom('exotic_stance', report.counts.exoticStance),
    ]),
    facet.list('signature', report.signature),
    facet.list('couplets', coupletStrings),
    facet.list('hazards', hazardStrings),
    facet.group('runs', runParts),
  ])
}

/** Render a multi-surface CorpusParticleEcology as a 0-error parseable Spw card. */
export function formatParticleEcologySpw(ecology: CorpusParticleEcology): string {
  const lensGroups: SpwCardPart[] = ecology.lenses.slice(0, 16).map((l) =>
    facet.group(`lens_${l.lens}`, [
      facet.atom('uses', l.uses),
      facet.atom('files', l.files),
      facet.atom('focuses', l.distinctFocuses),
      facet.atom('bits', l.bits),
      facet.str('top_focus', l.topFocus ?? '_'),
      facet.atom('top_share', l.topShare),
      facet.atom('header_bits', l.bySlot.header.bits),
      facet.atom('frame_bits', l.bySlot.frame_head.bits),
    ]),
  )

  const liftStrings = ecology.liftEdges
    .slice(0, 12)
    .map((e) => `${e.left} <-> ${e.right} (lift=${e.lift}, files=${e.coFiles})`)

  const clusterStrings = ecology.clusters
    .slice(0, 12)
    .map((c) => `${c.surfaceCount}x [${c.signature.join(' ; ')}]`)

  return formatSpwCard('particle_ecology', [
    facet.atom('schema', ecology.schema),
    facet.atom('surfaces', ecology.surfaceCount),
    facet.group('totals', [
      facet.atom('anchor', ecology.totals.anchor),
      facet.atom('lens', ecology.totals.lens),
      facet.atom('focus', ecology.totals.focus),
      facet.atom('field', ecology.totals.field),
      facet.atom('reading', ecology.totals.reading),
      facet.atom('hazards', ecology.totals.hazards),
    ]),
    facet.group('lenses', lensGroups),
    facet.list('lift_pairs', liftStrings),
    facet.list('signature_clusters', clusterStrings),
  ])
}
