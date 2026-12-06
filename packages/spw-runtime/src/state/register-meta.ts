/**
 * Pure metadata cloning, phase-envelope progression, and snapshot helpers for
 * RegisterBank. Stateless and browser-safe.
 */

import { cloneRuntimeValue, nowIso } from './runtime-value'
import type {
  PhaseEnvelope,
  PhaseFacet,
  RegisterAddress,
  RegisterDescriptor,
  RegisterEntry,
  RegisterId,
  RegisterMeta,
  RegisterPhase,
  RegisterSnapshot,
  RuntimeValence,
} from './types'
import { LIMINALITY_ORDER, PHASE_ORDER } from './types'

/** @spw:axis[stability] - Fixed-depth provenance ring to bound per-cell metadata memory. */
export const PROVENANCE_DEPTH_LIMIT = 16

/** @spw:axis[quality=bone] - Normalization clamp for structural stability. */
export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  if (value < 0) return 0
  if (value > 1) return 1
  return value
}

export function cloneUnknown(value: unknown): unknown {
  if (value === null || value === undefined || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(cloneUnknown)
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = cloneUnknown(v)
  }
  return out
}

export function cloneRecord(
  record: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!record) return undefined
  const cloned: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(record)) {
    cloned[key] = cloneUnknown(value)
  }
  return cloned
}

export function cloneValence(valence: readonly RuntimeValence[] | undefined): RuntimeValence[] {
  return valence ? [...valence] : []
}

export function cloneSemanticFrames(
  frames: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  return cloneRecord(frames)
}

export function clonePhaseEnvelope(phases: PhaseEnvelope | undefined): PhaseEnvelope | undefined {
  if (!phases) return undefined
  return {
    ...phases,
    facets: phases.facets.map(f => ({
      ...f,
      ...(f.data ? { data: cloneRecord(f.data) } : {}),
    })),
    lineage: phases.lineage ? [...phases.lineage] : undefined,
  }
}

export function cloneAddress(address: RegisterAddress | undefined): RegisterAddress | undefined {
  return address ? { ...address } : undefined
}

export function cloneRegisterMeta(meta: RegisterMeta, keyOverride?: RegisterId): RegisterMeta {
  return {
    ...meta,
    key: keyOverride ?? meta.key,
    descriptor: { ...meta.descriptor },
    provenance: [...(meta.provenance ?? [])],
    lenses: [...(meta.lenses ?? [])],
    valence: cloneValence(meta.valence),
    semanticFrames: cloneSemanticFrames(meta.semanticFrames),
    phases: clonePhaseEnvelope(meta.phases),
    address: cloneAddress(meta.address),
  }
}

export function cloneRegisterEntry(entry: RegisterEntry, keyOverride?: RegisterId): RegisterEntry {
  const key = keyOverride ?? entry.key
  return {
    key,
    value: cloneRuntimeValue(entry.value),
    meta: cloneRegisterMeta(entry.meta, key),
  }
}

export function createInitialMeta(key: RegisterId, descriptor: RegisterDescriptor): RegisterMeta {
  return {
    key,
    descriptor,
    writes: 0,
    lastUsedAt: nowIso(),
    immutable: false,
    provenance: ['init'],
    lenses: [],
    valence: [],
    liminality: LIMINALITY_ORDER[0],
    frequency: 0,
    coupling: 0,
    measureDepth: 0,
  }
}

export function pushProvenance(provenance: readonly string[], source: string): string[] {
  const next = [...provenance, source]
  return next.length <= PROVENANCE_DEPTH_LIMIT ? next : next.slice(next.length - PROVENANCE_DEPTH_LIMIT)
}

export function pushLens(lenses: readonly string[], lens: string): string[] {
  return lenses.includes(lens) ? [...lenses] : [...lenses, lens]
}

/**
 * Advance (or create) a phase envelope — additive and strictly monotonic.
 * A shallower phase records its facet but never lowers `current`.
 */
export function advancePhaseEnvelope(
  existing: PhaseEnvelope | undefined,
  phase: RegisterPhase,
  source: string,
  data?: Record<string, unknown>,
  evictable?: boolean,
): PhaseEnvelope {
  const phaseIndex = PHASE_ORDER.indexOf(phase)
  const facet: PhaseFacet = {
    phase,
    enrichedAt: nowIso(),
    source,
    ...(data ? { data: cloneRecord(data) } : {}),
    /** @spw:axis[representation=semantic] - Phase weight for cost model. */
    memoryWeight: phaseIndex >= 0 ? (phaseIndex + 1) / PHASE_ORDER.length : 0.5,
  }

  if (!existing) {
    return {
      current: phase,
      facets: [facet],
      ...(evictable !== undefined ? { evictable } : {}),
    }
  }

  const prevIndex = PHASE_ORDER.indexOf(existing.current)
  const current = prevIndex > phaseIndex ? existing.current : phase

  return {
    current,
    facets: [...existing.facets, facet],
    lineage: existing.lineage,
    evictable: evictable ?? existing.evictable,
  }
}

export function computeCouplingDensity(edgeCount: number, totalCells: number): number {
  const denominator = Math.max(totalCells - 1, 1)
  return clamp01(edgeCount / denominator)
}

export interface RegisterBankMaps {
  entries: Map<RegisterId, RegisterEntry>
  lensIndex: Map<string, Set<RegisterId>>
  couplingEdges: Map<RegisterId, Set<RegisterId>>
}

/** Serialize live bank maps into a deeply cloned, deterministic RegisterSnapshot. */
export function serializeRegisterSnapshot(
  maps: RegisterBankMaps,
  focusKey: RegisterId,
): RegisterSnapshot {
  const entries: RegisterSnapshot['entries'] = {}
  const lensIndex: RegisterSnapshot['lensIndex'] = {}
  const couplingEdges: RegisterSnapshot['couplingEdges'] = {}

  for (const [key, entry] of maps.entries.entries()) {
    entries[key] = cloneRegisterEntry(entry, key)
  }
  for (const [lens, keys] of maps.lensIndex.entries()) {
    lensIndex[lens] = [...keys].sort((a, b) => a.localeCompare(b))
  }
  for (const key of maps.entries.keys()) {
    const peers = maps.couplingEdges.get(key)
    couplingEdges[key] = peers ? [...peers].sort((a, b) => a.localeCompare(b)) : []
  }

  return { focusKey, entries, lensIndex, couplingEdges }
}

/** Hydrate live bank maps from a RegisterSnapshot without aliasing caller objects. */
export function hydrateRegisterSnapshot(
  maps: RegisterBankMaps,
  snapshot: RegisterSnapshot,
): void {
  const addLens = (lens: string, key: RegisterId): void => {
    const bucket = maps.lensIndex.get(lens) ?? new Set<RegisterId>()
    bucket.add(key)
    maps.lensIndex.set(lens, bucket)
  }

  maps.entries.clear()
  maps.lensIndex.clear()
  maps.couplingEdges.clear()

  for (const [rawKey, entry] of Object.entries(snapshot.entries)) {
    const key = rawKey as RegisterId
    const restored = cloneRegisterEntry(entry, key)
    maps.entries.set(key, restored)
    for (const lens of restored.meta.lenses) addLens(lens, key)
  }

  for (const [lens, keys] of Object.entries(snapshot.lensIndex ?? {})) {
    for (const key of keys) {
      const entry = maps.entries.get(key)
      if (!entry) continue
      addLens(lens, key)
      entry.meta.lenses = pushLens(entry.meta.lenses, lens)
    }
  }

  for (const [rawKey, peers] of Object.entries(snapshot.couplingEdges ?? {})) {
    const key = rawKey as RegisterId
    if (!maps.entries.has(key)) continue
    for (const peer of peers) {
      if (!maps.entries.has(peer)) continue
      if (!maps.couplingEdges.has(key)) maps.couplingEdges.set(key, new Set())
      if (!maps.couplingEdges.has(peer)) maps.couplingEdges.set(peer, new Set())
      maps.couplingEdges.get(key)!.add(peer)
      maps.couplingEdges.get(peer)!.add(key)
    }
  }
}
