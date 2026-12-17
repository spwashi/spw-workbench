/**
 * Scene-seed in-place kinematics & marketable channel projections.
 *
 * Interprets expressive Spw scene seeds in place — single standalone spells,
 * multi-beat sequences, or multi-frame worlds — to measure the linguistic
 * inertia (anchored structural commitments) and velocity (open affordances,
 * active discharges, and beat-to-beat slot displacement) of a semantic space,
 * alongside portability audits for X/Twitter posts, Midjourney depiction
 * scenes, and cross-model handoff briefs.
 */

import type {
  ASTNode,
  BindingNode,
  CapsuleNode,
  ExpressionNode,
  FrameNode,
  IdentifierNode,
  LiteralNode,
  OperationNode,
  ScopeNode,
  SeedNode,
  SequenceNode,
  Token,
} from '../types'
import { walkAST } from '../instrumentation'
import { lex } from '../lexer'
import { scanGeometry } from '../lite/scan'
import { fieldNorm, flux, type FieldState } from '../math/field'
import { parse } from '../parser'
import { facet, formatSpwCard } from './spw-card'

export const SCENE_KINEMATICS_SCHEMA = 'spw.kinematics/1' as const

export type KinematicRegime = 'poised' | 'ballistic' | 'orbital' | 'crystallized'

export interface SceneBeatMetrics {
  index: number
  label: string
  concepts: string[]
  scenes: string[]
  modes: string[]
  materials: string[]
  bindings: number
  chosen: number
  measured: number
  derived: number
  collapsed: number
  substrate: number
  potentials: number
  wonders: number
  discharges: number
  postfixActs: number
  casts: number
  holes: number
  closedBounds: number
  openIons: number
}

export interface XPostChannelReadiness {
  charCount: number
  fits280: boolean
  hashtags: string[]
  cashtags: string[]
  mentions: string[]
  replyHoles: number
  clean: boolean
  notes: string[]
}

export interface MidjourneyChannelReadiness {
  ready: boolean
  concepts: string[]
  scenes: string[]
  modes: string[]
  materials: string[]
  enclosures: {
    basinBody: number
    apertureFrame: number
    bellScope: number
    conduitCapsule: number
    sluiceStream: number
    openIons: number
  }
  axes: Record<string, string>
}

export interface ModelBriefReadiness {
  parseClean: boolean
  cardLawHolds: boolean
  errors: number
  warnings: number
  proseFallback: boolean
  openWonders: number
  openHoles: number
}

export interface SceneChannelReadiness {
  xPost: XPostChannelReadiness
  midjourney: MidjourneyChannelReadiness
  modelBrief: ModelBriefReadiness
}

export interface SceneKinematicsReport {
  schema: typeof SCENE_KINEMATICS_SCHEMA
  uri?: string
  beatCount: number
  inertia: number
  velocity: number
  momentum: number
  anchorMass: number
  driveForce: number
  beatDisplacement: number
  slotPersistence: number
  regime: KinematicRegime
  beats: SceneBeatMetrics[]
  channels: SceneChannelReadiness
  pivots: string[]
}

const round3 = (n: number): number => Math.round(n * 1000) / 1000

function uniq(items: readonly string[]): string[] {
  return [...new Set(items.map(s => s.trim()).filter(Boolean))]
}

function unquote(raw: string): string {
  if (
    (raw.startsWith('"') && raw.endsWith('"'))
    || (raw.startsWith("'") && raw.endsWith("'"))
    || (raw.startsWith('`') && raw.endsWith('`'))
  ) {
    return raw.slice(1, -1)
  }
  return raw
}

function collectIdentifiers(node: ASTNode | undefined, limit = 8): string[] {
  if (!node) return []
  const found: string[] = []
  walkAST(node, child => {
    if (found.length >= limit) return
    if (child.type === 'Identifier') {
      found.push((child as IdentifierNode).token.value)
    } else if (child.type === 'Literal') {
      const lit = child as LiteralNode
      if (lit.token.type === 'STRING' || lit.token.type === 'PHRASE') {
        found.push(unquote(lit.token.value))
      }
    }
  })
  return uniq(found)
}

function capsuleLabel(cap: CapsuleNode): string | undefined {
  if (cap.tag?.value) return cap.tag.value
  if (cap.channel?.type === 'Identifier') return cap.channel.token.value
  if (cap.channel?.type === 'Literal') return unquote(cap.channel.token.value)
  const inner = collectIdentifiers(cap.interior, 2)
  return inner[0]
}

function bindingKeyLabel(node: ASTNode): string | undefined {
  if (node.type === 'Identifier') return (node as IdentifierNode).token.value
  if (node.type === 'Literal') return unquote((node as LiteralNode).token.value)
  if (node.type === 'Operation') {
    const op = node as OperationNode
    if (op.operatorLabel?.value) return `${op.operator.value}${op.operatorLabel.value}`
    if (op.subject) {
      const inner = bindingKeyLabel(op.subject)
      if (inner) return `${op.operator.value}${inner}`
    }
    return op.operator.value
  }
  return undefined
}

function bindingScalarLabel(expr: ExpressionNode): string | undefined {
  const first = expr.terms[0]
  if (!first) return undefined
  if (first.type === 'Literal') return unquote((first as LiteralNode).token.value)
  if (first.type === 'Identifier') return (first as IdentifierNode).token.value
  if (first.type === 'Operation') {
    const op = first as OperationNode
    if (op.operatorLabel?.value) return `${op.operator.value}${op.operatorLabel.value}`
  }
  return undefined
}

function sliceBeatNodes(root: ASTNode | undefined): Array<{ label: string; node: ASTNode; spanStart: number; spanEnd: number }> {
  if (!root || root.type !== 'Seed') return []
  const seedExpr = (root as SeedNode).expression
  if (seedExpr.type !== 'Sequence') {
    return [{ label: 'beat_1', node: seedExpr, spanStart: seedExpr.span.start.offset, spanEnd: seedExpr.span.end.offset }]
  }

  const seq = seedExpr as SequenceNode
  const exprs = seq.expressions
  if (exprs.length === 0) return []

  // Group `#>` anchor particles with the frame/expression immediately following them
  const beats: Array<{ label: string; nodes: ExpressionNode[]; spanStart: number; spanEnd: number }> = []
  let pendingAnchor: string | undefined
  let pendingStart: number | undefined

  for (const expr of exprs) {
    const term0 = expr.terms[0] as { type?: string; value?: string; token?: Token } | undefined
    const rawVal = term0?.token?.value ?? term0?.value ?? ''
    if (term0?.type === 'Particle' && typeof rawVal === 'string') {
      if (rawVal.startsWith('#>')) {
        pendingAnchor = rawVal.slice(2) || `beat_${beats.length + 1}`
        pendingStart = expr.span.start.offset
      }
      // Lens/focus header particles (`#:`, `#!`) ride with the upcoming or current beat
      if (beats.length > 0 && !pendingAnchor) {
        beats[beats.length - 1]!.nodes.push(expr)
        beats[beats.length - 1]!.spanEnd = expr.span.end.offset
      }
      continue
    }

    let label = pendingAnchor
    if (!label && term0?.type === 'Operation') {
      const op = term0 as unknown as OperationNode
      if (op.operator.value === '^' && op.frame?.content?.[0]?.type === 'Literal') {
        label = unquote((op.frame.content[0] as LiteralNode).token.value)
      } else if (op.operatorLabel?.value) {
        label = `${op.operator.value}${op.operatorLabel.value}`
      }
    }
    beats.push({
      label: label || `beat_${beats.length + 1}`,
      nodes: [expr],
      spanStart: pendingStart ?? expr.span.start.offset,
      spanEnd: expr.span.end.offset,
    })
    pendingAnchor = undefined
    pendingStart = undefined
  }

  if (beats.length === 0) {
    return [{ label: 'beat_1', node: seedExpr, spanStart: seedExpr.span.start.offset, spanEnd: seedExpr.span.end.offset }]
  }

  return beats.map((b, idx) => ({
    label: b.label || `beat_${idx + 1}`,
    node: b.nodes.length === 1 ? b.nodes[0]! : ({ type: 'Sequence', span: seedExpr.span, expressions: b.nodes } as SequenceNode),
    spanStart: b.spanStart,
    spanEnd: b.spanEnd,
  }))
}

function analyzeBeat(
  index: number,
  label: string,
  node: ASTNode,
  tokensInRange: readonly Token[],
  sliceSource: string,
): { metrics: SceneBeatMetrics; axes: Record<string, string> } {
  const concepts: string[] = []
  const scenes: string[] = []
  const modes: string[] = []
  const materials: string[] = []
  const axes: Record<string, string> = {}

  let bindings = 0
  let chosen = 0
  let measured = 0
  let derived = 0
  let collapsed = 0
  let substrate = 0
  let potentials = 0
  let wonders = 0
  let discharges = 0
  let postfixActs = 0

  walkAST(node, cur => {
    if (cur.type === 'Capsule') {
      const c = capsuleLabel(cur as CapsuleNode)
      if (c) concepts.push(c)
    } else if (cur.type === 'Scope') {
      const sc = cur as ScopeNode
      if (sc.name?.value) scenes.push(sc.name.value)
      scenes.push(...collectIdentifiers(sc.sequence, 4))
    } else if (cur.type === 'Frame') {
      modes.push(...collectIdentifiers(cur as FrameNode, 6))
    } else if (cur.type === 'Body') {
      materials.push(...collectIdentifiers(cur, 8))
    } else if (cur.type === 'Binding') {
      bindings++
      const b = cur as BindingNode
      const k = bindingKeyLabel(b.key)
      const v = bindingScalarLabel(b.value)
      if (k && v !== undefined) axes[k] = v
    } else if (cur.type === 'Operation') {
      const op = cur as OperationNode
      if (op.position === 'postfix') postfixActs++
      switch (op.operator.value) {
        case '=':
          chosen++
          if (op.operatorLabel?.value && op.frame) {
            const items = collectIdentifiers(op.frame, 2)
            if (items[0]) axes[op.operatorLabel.value] = items[0]
          }
          break
        case '%':
          measured++
          if (op.operatorLabel?.value && op.frame) {
            const valTok = op.frame.content[0]
            if (valTok) {
              const items = collectIdentifiers(op.frame, 1)
              if (items[0]) axes[op.operatorLabel.value] = items[0]
            }
          }
          break
        case '^':
          derived++
          break
        case '*':
          collapsed++
          break
        case '$':
          substrate++
          break
        case '~':
          potentials++
          break
        case '?':
          wonders++
          break
        case '!':
          discharges++
          break
      }
    }
  })

  let holes = 0
  let casts = 0
  for (const tok of tokensInRange) {
    if (tok.type === 'HOLE') holes++
    if (
      (tok.type === 'CONNECTOR' && (tok.value === '~>' || tok.value === '->'))
      || tok.type === 'ARROW'
    ) {
      casts++
    }
  }

  const lite = scanGeometry(sliceSource)
  const totalOpenBounds =
    lite.bounds.body + lite.bounds.frame + lite.bounds.scope + lite.bounds.capsule + lite.bounds.stream + lite.bounds.nrange
  const openIons = Math.max(0, lite.balance)
  const closedBounds = Math.max(0, totalOpenBounds - openIons)

  return {
    metrics: {
      index,
      label,
      concepts: uniq(concepts),
      scenes: uniq(scenes),
      modes: uniq(modes),
      materials: uniq(materials),
      bindings,
      chosen,
      measured,
      derived,
      collapsed,
      substrate,
      potentials,
      wonders,
      discharges,
      postfixActs,
      casts,
      holes,
      closedBounds,
      openIons,
    },
    axes,
  }
}

function jaccardTurnover(a: readonly string[], b: readonly string[]): { shared: number; turnover: number } {
  const sa = new Set(a)
  const sb = new Set(b)
  if (sa.size === 0 && sb.size === 0) return { shared: 0, turnover: 0 }
  let inter = 0
  for (const x of sa) if (sb.has(x)) inter++
  const union = sa.size + sb.size - inter
  return {
    shared: union === 0 ? 0 : inter / union,
    turnover: union === 0 ? 0 : (union - inter) / union,
  }
}

function beatFieldVector(m: SceneBeatMetrics): FieldState {
  return {
    committed: m.bindings + m.chosen + m.collapsed + m.substrate,
    measured: m.measured + m.derived,
    potential: m.potentials + m.wonders + m.holes,
    kinetic: m.discharges + m.postfixActs + m.casts,
  }
}

export function auditXPostReadiness(source: string, holesCount: number): XPostChannelReadiness {
  const trimmed = source.trim()
  const charCount = [...trimmed].length
  const fits280 = charCount <= 280

  // Strip comments/strings conservatively? On X, plain-text posts expose EVERY character in quotes or code to twitter-text!
  const hashtags = uniq(
    [...trimmed.matchAll(/(?:^|[^A-Za-z0-9_&])#([A-Za-z][A-Za-z0-9_]*)/g)].map(m => `#${m[1]}`),
  )
  const cashtags = uniq(
    [...trimmed.matchAll(/(?:^|[^A-Za-z0-9_])\$([A-Za-z]{1,6})(?![A-Za-z0-9_])/g)].map(m => `$${m[1]}`),
  )
  const mentions = uniq(
    [...trimmed.matchAll(/(?:^|[^A-Za-z0-9_])@([A-Za-z_][A-Za-z0-9_]*)/g)]
      .filter(m => m[1] !== '_')
      .map(m => `@${m[1]}`),
  )

  const notes: string[] = []
  if (!fits280) notes.push(`${charCount - 280} chars over 280-char single-post frame`)
  if (hashtags.length > 0) notes.push(`hashtags (${hashtags.join(', ')}) auto-link on X; prefer #>, #:, #!, or #[...]`)
  if (cashtags.length > 0) notes.push(`cashtags (${cashtags.join(', ')}) trigger ticker links on X; prefer $%[a, b]`)
  if (mentions.length > 0) notes.push(`bare @names (${mentions.join(', ')}) ping X handles; prefer tight left@right or @(<lens>)`)
  if (holesCount > 0) notes.push(`${holesCount} open _ hole(s) invite quote-tweet completion`)

  return {
    charCount,
    fits280,
    hashtags,
    cashtags,
    mentions,
    replyHoles: holesCount,
    clean: fits280 && hashtags.length === 0 && cashtags.length === 0 && mentions.length === 0,
    notes,
  }
}

/**
 * Interpret a `.spw` scene seed in place to measure its semantic inertia,
 * velocity, regime, and marketable channel readiness.
 */
export function measureSceneKinematics(
  source: string,
  options: { uri?: string } = {},
): SceneKinematicsReport {
  const lexed = lex(source, { eventPolicy: 'none' })
  const parsed = parse(source, { eventPolicy: 'diagnostics', path: options.uri })
  const lite = scanGeometry(source)

  const slices = sliceBeatNodes(parsed.ast ?? undefined)
  const allAxes: Record<string, string> = {}
  const beats: SceneBeatMetrics[] = slices.map((s, idx) => {
    const inRange = lexed.tokens.filter(
      t => t.span.start.offset >= s.spanStart && t.span.end.offset <= s.spanEnd,
    )
    const subSource = source.slice(s.spanStart, s.spanEnd)
    const { metrics, axes } = analyzeBeat(idx, s.label, s.node, inRange, subSource)
    Object.assign(allAxes, axes)
    return metrics
  })

  // Also capture `%key[number]` frame literals into axes when present
  for (let i = 0; i < lexed.tokens.length - 3; i++) {
    const op = lexed.tokens[i]
    const id = lexed.tokens[i + 1]
    const open = lexed.tokens[i + 2]
    const num = lexed.tokens[i + 3]
    if (
      (op?.value === '%' || op?.value === '=')
      && id?.type === 'IDENTIFIER'
      && open?.value === '['
      && (num?.type === 'NUMBER' || num?.type === 'IDENTIFIER')
    ) {
      allAxes[id.value] ??= num.value
    }
  }

  let totalBindings = 0
  let totalChosen = 0
  let totalCollapsed = 0
  let totalSubstrate = 0
  let totalClosedBounds = 0
  let totalHoles = 0
  let totalPotentials = 0
  let totalWonders = 0
  let totalDischarges = 0
  let totalPostfix = 0
  let totalCasts = 0
  let totalOpenIons = Math.max(0, lite.balance)

  for (const b of beats) {
    totalBindings += b.bindings
    totalChosen += b.chosen
    totalCollapsed += b.collapsed
    totalSubstrate += b.substrate
    totalClosedBounds += b.closedBounds
    totalHoles += b.holes
    totalPotentials += b.potentials
    totalWonders += b.wonders
    totalDischarges += b.discharges
    totalPostfix += b.postfixActs
    totalCasts += b.casts
  }

  const anchorsCount = lexed.tokens.filter(t => t.type === 'PARTICLE' && t.value.startsWith('#>')).length

  // Multi-beat slot persistence & displacement across consecutive beats
  let slotPersistence = 0
  let beatDisplacement = 0
  if (beats.length >= 2) {
    let sharedSum = 0
    let dispSum = 0
    for (let i = 0; i < beats.length - 1; i++) {
      const prev = beats[i]!
      const next = beats[i + 1]!
      const cTurn = jaccardTurnover(prev.concepts, next.concepts)
      const sTurn = jaccardTurnover(prev.scenes, next.scenes)
      const mTurn = jaccardTurnover(prev.modes, next.modes)
      const bTurn = jaccardTurnover(prev.materials, next.materials)
      const slotShared = (cTurn.shared + sTurn.shared + mTurn.shared + bTurn.shared) / 4
      const slotMove = (cTurn.turnover + sTurn.turnover + mTurn.turnover + bTurn.turnover) / 4

      const fPrev = beatFieldVector(prev)
      const fNext = beatFieldVector(next)
      const deltaField: FieldState = {
        committed: Math.abs(flux(1, fPrev.committed!, fNext.committed!)),
        measured: Math.abs(flux(1, fPrev.measured!, fNext.measured!)),
        potential: Math.abs(flux(1, fPrev.potential!, fNext.potential!)),
        kinetic: Math.abs(flux(1, fPrev.kinetic!, fNext.kinetic!)),
      }
      const normScale = Math.max(1, fieldNorm(fPrev) + fieldNorm(fNext))
      const fieldStep = fieldNorm(deltaField) / normScale

      sharedSum += slotShared
      dispSum += slotMove * 1.4 + fieldStep * 1.2
    }
    const transitions = beats.length - 1
    slotPersistence = round3(sharedSum / transitions)
    beatDisplacement = round3(dispSum / transitions)
  }

  const beatCount = Math.max(1, beats.length)
  const anchorMass = round3(
    (totalBindings * 1.5
      + totalChosen * 1.2
      + totalCollapsed * 1.5
      + totalSubstrate * 1.2
      + totalClosedBounds * 0.6
      + anchorsCount * 1.0) / beatCount,
  )
  const driveForce = round3(
    (totalHoles * 1.6
      + totalPotentials * 1.1
      + totalWonders * 1.3
      + totalDischarges * 1.2
      + totalPostfix * 1.1
      + totalCasts * 1.4) / beatCount
      + totalOpenIons * 1.8,
  )

  const effectiveAnchor = anchorMass + slotPersistence * 2.5
  const inertia = round3(
    effectiveAnchor + driveForce === 0
      ? 0
      : effectiveAnchor / (effectiveAnchor + driveForce + 1.0),
  )
  const velocity = round3(driveForce * (1 - 0.35 * inertia) + beatDisplacement)
  const momentum = round3(anchorMass * velocity)

  let regime: KinematicRegime
  if (inertia >= 0.42 && velocity >= 1.1) {
    regime = 'orbital'
  } else if (inertia >= 0.55 && velocity < 1.1) {
    regime = 'crystallized'
  } else if (inertia < 0.42 && velocity >= 1.8) {
    regime = 'ballistic'
  } else {
    regime = 'poised'
  }

  const allConcepts = uniq(beats.flatMap(b => b.concepts))
  const allScenes = uniq(beats.flatMap(b => b.scenes))
  const allModes = uniq(beats.flatMap(b => b.modes))
  const allMaterials = uniq(beats.flatMap(b => b.materials)).slice(0, 12)

  const xPost = auditXPostReadiness(source, totalHoles)
  const midjourney: MidjourneyChannelReadiness = {
    ready: Boolean(allConcepts.length || allScenes.length || lite.bounds.body > 0),
    concepts: allConcepts,
    scenes: allScenes,
    modes: allModes,
    materials: allMaterials,
    enclosures: {
      basinBody: lite.bounds.body,
      apertureFrame: lite.bounds.frame,
      bellScope: lite.bounds.scope,
      conduitCapsule: lite.bounds.capsule,
      sluiceStream: lite.bounds.stream,
      openIons: totalOpenIons,
    },
    axes: allAxes,
  }
  const proseFallback = Boolean(parsed.ast?.expression.type === 'Prose')
  const modelBrief: ModelBriefReadiness = {
    parseClean: parsed.errors.length === 0 && !proseFallback && !parsed.completeness.holes?.length,
    cardLawHolds: true,
    errors: parsed.errors.length,
    warnings: parsed.warnings.length,
    proseFallback,
    openWonders: totalWonders,
    openHoles: totalHoles,
  }

  const pivots: string[] = []
  if (regime === 'ballistic') {
    pivots.push('anchor one recurring noun with =bias or key: value to enter orbital motion')
  } else if (regime === 'crystallized') {
    pivots.push('introduce a ?["wonder"] or _ hole to reopen exploration along one axis')
  } else if (regime === 'orbital') {
    pivots.push('keep anchor bindings locked while mutating one [mode] or ~potential per beat')
  } else {
    pivots.push('add a second beat or postfix ~! chain to turn poised potential into trajectory')
  }
  if (!xPost.clean && xPost.fits280) {
    pivots.push('replace bare #tag / $word / @name with #>, $%[...], or @(<lens>) for clean X lexing')
  }

  return {
    schema: SCENE_KINEMATICS_SCHEMA,
    ...(options.uri ? { uri: options.uri } : {}),
    beatCount,
    inertia,
    velocity,
    momentum,
    anchorMass,
    driveForce,
    beatDisplacement,
    slotPersistence,
    regime,
    beats,
    channels: {
      xPost,
      midjourney,
      modelBrief,
    },
    pivots,
  }
}

/**
 * Emit a self-contained, parseable Spw intermediate card for `SceneKinematicsReport`.
 */
export function formatSceneKinematicsSpw(report: SceneKinematicsReport): string {
  const { xPost, midjourney, modelBrief } = report.channels
  return formatSpwCard('scene_kinematics', [
    facet.str('schema', report.schema),
    ...(report.uri ? [facet.path('uri', report.uri)] : []),
    facet.atom('beats', report.beatCount),
    facet.atom('regime', `#${report.regime}`),
    facet.group('measures', [
      facet.atom('inertia', report.inertia),
      facet.atom('velocity', report.velocity),
      facet.atom('momentum', report.momentum),
      facet.atom('anchorMass', report.anchorMass),
      facet.atom('driveForce', report.driveForce),
      facet.atom('beatDisplacement', report.beatDisplacement),
      facet.atom('slotPersistence', report.slotPersistence),
    ]),
    facet.group('x_post', [
      facet.atom('chars', xPost.charCount),
      facet.flag('fits280', xPost.fits280),
      facet.flag('clean', xPost.clean),
      facet.atom('replyHoles', xPost.replyHoles),
      facet.list('hashtags', xPost.hashtags),
      facet.list('cashtags', xPost.cashtags),
      facet.list('mentions', xPost.mentions),
    ]),
    facet.group('midjourney', [
      facet.flag('ready', midjourney.ready),
      facet.list('concepts', midjourney.concepts),
      facet.list('scenes', midjourney.scenes),
      facet.list('modes', midjourney.modes),
      facet.list('materials', midjourney.materials),
      facet.atom('openIons', midjourney.enclosures.openIons),
      facet.list(
        'axes',
        Object.entries(midjourney.axes).map(([k, v]) => `${k}=${v}`),
      ),
    ]),
    facet.group('model_brief', [
      facet.flag('parseClean', modelBrief.parseClean),
      facet.flag('cardLaw', modelBrief.cardLawHolds),
      facet.atom('openWonders', modelBrief.openWonders),
      facet.atom('openHoles', modelBrief.openHoles),
    ]),
    facet.list('pivots', report.pivots),
  ])
}
