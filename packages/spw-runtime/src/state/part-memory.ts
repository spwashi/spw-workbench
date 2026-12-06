/**
 * Part memory — keeps partially compiled parts (spw.partial-compile/1) in a
 * RegisterBank under their keys with the `part` lens.
 *
 * Laws (from .agents/plans/host-receipts/wip.spw ~[part_memory]):
 *   1. Each deeper compile of a part adds a phase facet (lex → parse → semantic
 *      → pragmatic) to its register cell; a shallower compile never lowers a
 *      cell's phase and never overwrites a richer semantic body value or hash.
 *   2. A semantic cell whose stored hash differs from its part's recompile (or
 *      whose part is no longer in the surface) is listed stale by `staleParts`.
 *   3. Part cells mark their phase envelope `evictable` by default, so under a
 *      MemoryBudget, cheap `lex` and `parse` facets evict before `semantic` or
 *      `pragmatic` ones.
 *   4. Local concept references (`foo.>`) optionally couple existing target
 *      part cells, so referenced parts gain coupling resistance under eviction.
 *
 * Browser-safe: imports only types and `$register` from `@spwashi/spw-seed`.
 */

import {
  $register,
  type CompiledPart,
  type PartMode,
  type PartReading,
  type PartRef,
  type PartReference,
  type PartScene,
  type PartTable,
  type PartValue,
} from '@spwashi/spw-seed'
import type { RegisterBank } from './register-bank'
import type { Liminality, RegisterId, RegisterPhase, RuntimeValue } from './types'

export const PART_LENS = 'part' as const

export interface RememberPartsOptions {
  /** Optional prefix placed before each part key in the bank (e.g. `surface:`). */
  prefix?: string
  /** Provenance source label (default `part:<reading>`). */
  source?: string
  /** Whether earlier phase facets may be stripped under a MemoryBudget (default true). */
  evictable?: boolean
  /** Couple cells when a `concept` reading resolves local `ref.part` targets that exist in the bank (default true). */
  coupleRefs?: boolean
  /** Optional liminality to assign to stored part cells. */
  liminality?: Liminality
}

export interface StalePartEntry {
  /** Register key inside the RegisterBank. */
  key: RegisterId
  /** Unprefixed part key (e.g. `hosts.door`). */
  partKey: string
  /** Whether the part's source text changed or disappeared from the surface. */
  reason: 'changed' | 'missing'
  /** Hash remembered on the semantic cell. */
  storedHash: string
  /** Hash in the current surface, or null when missing. */
  currentHash: string | null
}

function registerKeyFor(partKey: string, prefix = ''): RegisterId {
  return $register`${prefix}${partKey}`
}

/** Clone disclosed slot fields shared between PhaseFacet.data and semanticFrames. */
function cloneDisclosedSlots(part: CompiledPart): Record<string, unknown> {
  const slots: Record<string, unknown> = {}
  if (part.parts) slots.parts = part.parts.map(ref => ({ ...ref }))
  if (part.hash) slots.hash = part.hash
  if (part.mode) slots.mode = { ...part.mode, notes: { ...part.mode.notes } }
  if (part.scene) slots.scene = { ...part.scene, holders: [...part.scene.holders], beside: [...part.scene.beside] }
  if (part.refs) slots.refs = part.refs.map(ref => ({ ...ref }))
  return slots
}

function partFacetData(part: CompiledPart): Record<string, unknown> {
  return {
    partKey: part.key,
    name: part.name,
    kind: part.kind,
    line: part.line,
    reading: part.reading,
    selector: part.selector,
    span: [...part.span],
    ...cloneDisclosedSlots(part),
  }
}

function summaryValueOf(part: CompiledPart): RuntimeValue {
  return {
    key: part.key,
    name: part.name,
    kind: part.kind,
    line: part.line,
    selector: part.selector,
    span: [...part.span],
  }
}

interface PartMemoryFrames {
  partKey?: string
  hash?: string
  parts?: PartRef[]
  mode?: PartMode
  scene?: PartScene
  refs?: PartReference[]
  readings?: PartReading[]
}

function readPartFrames(frames: Record<string, unknown> | undefined): PartMemoryFrames {
  if (!frames) return {}
  return {
    partKey: typeof frames.partKey === 'string' ? frames.partKey : undefined,
    hash: typeof frames.hash === 'string' && frames.hash.length > 0 ? frames.hash : undefined,
    parts: Array.isArray(frames.parts) ? (frames.parts as PartRef[]) : undefined,
    mode: frames.mode && typeof frames.mode === 'object' ? (frames.mode as PartMode) : undefined,
    scene: frames.scene && typeof frames.scene === 'object' ? (frames.scene as PartScene) : undefined,
    refs: Array.isArray(frames.refs) ? (frames.refs as PartReference[]) : undefined,
    readings: Array.isArray(frames.readings) ? [...(frames.readings as PartReading[])] : undefined,
  }
}

function readStoredHash(frames: Record<string, unknown> | undefined): string | undefined {
  return readPartFrames(frames).hash
}

/**
 * Remember one or more compiled parts in `bank` under their keys with the `part`
 * lens. Returns the register keys touched, in input order.
 */
export function rememberParts(
  bank: RegisterBank,
  parts: readonly CompiledPart[],
  options: RememberPartsOptions = {},
): RegisterId[] {
  const prefix = options.prefix ?? ''
  const evictable = options.evictable ?? true
  const coupleRefs = options.coupleRefs !== false
  const touched: RegisterId[] = []
  const pendingCouplings: Array<{ from: RegisterId; to: RegisterId }> = []

  for (const part of parts) {
    const key = registerKeyFor(part.key, prefix)
    const existingMeta = bank.materialize(key)
    const existingFrames = existingMeta?.semanticFrames
    const existingHash = readStoredHash(existingFrames)
    const existingReadings = Array.isArray(existingFrames?.readings)
      ? (existingFrames.readings as PartReading[])
      : []
    const readings = existingReadings.includes(part.reading)
      ? [...existingReadings]
      : [...existingReadings, part.reading]

    const mergedFrames: Record<string, unknown> = {
      ...(existingFrames ?? {}),
      partKey: part.key,
      name: part.name,
      kind: part.kind,
      line: part.line,
      span: [...part.span],
      readings,
      ...(existingHash ? { hash: existingHash } : {}),
      ...cloneDisclosedSlots(part),
    }

    const source = options.source ?? `part:${part.reading}`
    const facetData = partFacetData(part)
    const hasSemanticBody = existingHash !== undefined
    const nextValue: RuntimeValue =
      part.reading === 'body' && part.value !== undefined
        ? (part.value as RuntimeValue)
        : hasSemanticBody
          ? bank.peek(key)
          : summaryValueOf(part)

    bank.set(key, nextValue, {
      source,
      phase: part.phase,
      facetData,
      evictable,
      lenses: [PART_LENS],
      liminality: options.liminality,
      registerRole: `part:${part.kind}`,
      semanticFrames: mergedFrames,
      force: true,
    })

    if (coupleRefs && part.refs) {
      for (const ref of part.refs) {
        if (!ref.part || ref.part === part.key) continue
        pendingCouplings.push({ from: key, to: registerKeyFor(ref.part, prefix) })
      }
    }

    touched.push(key)
  }

  // Second pass: couple local references only when the target cell is already remembered.
  for (const { from, to } of pendingCouplings) {
    if (bank.materialize(to)) {
      bank.couple(from, to)
    }
  }

  return touched
}

/** Return the stored semantic body hash for a remembered part, if present. */
export function partHashInBank(bank: RegisterBank, partKey: string, prefix = ''): string | undefined {
  const meta = bank.materialize(registerKeyFor(partKey, prefix))
  if (!meta) return undefined
  const fromFrames = readStoredHash(meta.semanticFrames)
  if (fromFrames) return fromFrames
  const facets = meta.phases?.facets ?? []
  for (let i = facets.length - 1; i >= 0; i--) {
    const hash = facets[i]?.data?.hash
    if (typeof hash === 'string' && hash.length > 0) return hash
  }
  return undefined
}

/** List all unprefixed part keys remembered in `bank` (optionally scoped by `prefix`). */
export function rememberedPartKeys(bank: RegisterBank, prefix = ''): string[] {
  const out: string[] = []
  for (const key of bank.keysForLens(PART_LENS)) {
    if (prefix && !key.startsWith(prefix)) continue
    out.push(prefix ? key.slice(prefix.length) : key)
  }
  return out
}

function isPartTable(input: readonly CompiledPart[] | PartTable): input is PartTable {
  return !Array.isArray(input) && typeof (input as PartTable).hashOf === 'function'
}

/**
 * List remembered semantic part cells whose stored hash differs from `current`
 * (or whose part no longer exists when `current` is a `PartTable`).
 *
 * Passing a `PartTable` checks container hashes with zero parses via `hashOf`.
 */
export function staleParts(
  bank: RegisterBank,
  current: readonly CompiledPart[] | PartTable,
  options: { prefix?: string } = {},
): StalePartEntry[] {
  const prefix = options.prefix ?? ''
  const stale: StalePartEntry[] = []

  if (isPartTable(current)) {
    for (const key of bank.keysForLens(PART_LENS)) {
      if (prefix && !key.startsWith(prefix)) continue
      const partKey = prefix ? key.slice(prefix.length) : key
      const storedHash = partHashInBank(bank, partKey, prefix)
      if (!storedHash) continue
      const currentHash = current.hashOf(partKey)
      if (currentHash === null) {
        stale.push({ key, partKey, reason: 'missing', storedHash, currentHash: null })
      } else if (currentHash !== storedHash) {
        stale.push({ key, partKey, reason: 'changed', storedHash, currentHash })
      }
    }
    return stale
  }

  const byKey = new Map<string, CompiledPart>()
  for (const part of current) {
    if (part.hash) byKey.set(part.key, part)
  }

  for (const [partKey, part] of byKey) {
    const key = registerKeyFor(partKey, prefix)
    const storedHash = partHashInBank(bank, partKey, prefix)
    if (!storedHash || !part.hash) continue
    if (part.hash !== storedHash) {
      stale.push({ key, partKey, reason: 'changed', storedHash, currentHash: part.hash })
    }
  }

  return stale.sort((a, b) => a.partKey.localeCompare(b.partKey))
}

export interface RememberedPartView {
  key: RegisterId
  partKey: string
  phase?: RegisterPhase
  hash?: string
  value: PartValue | RuntimeValue
  parts?: PartRef[]
  mode?: PartMode
  scene?: PartScene
  refs?: PartReference[]
  readings: PartReading[]
}

/** Inspect all slots currently remembered on a part cell without mutating the bank. */
export function readRememberedPart(
  bank: RegisterBank,
  partKey: string,
  prefix = '',
): RememberedPartView | undefined {
  const key = registerKeyFor(partKey, prefix)
  const meta = bank.materialize(key)
  if (!meta || !meta.lenses.includes(PART_LENS)) return undefined
  const parsed = readPartFrames(meta.semanticFrames)
  return {
    key,
    partKey,
    phase: meta.phases?.current,
    hash: partHashInBank(bank, partKey, prefix),
    value: bank.peek(key),
    parts: parsed.parts,
    mode: parsed.mode,
    scene: parsed.scene,
    refs: parsed.refs,
    readings: parsed.readings ?? [],
  }
}
