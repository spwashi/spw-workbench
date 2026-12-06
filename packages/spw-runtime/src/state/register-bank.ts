import { descriptorForKey } from './type-affinities'
import type { Substrate } from '../pipeline/substrate'
import type {
  PhaseFacet,
  PhaseEnvelope,
  Liminality,
  RegisterAddress,
  RegisterEntry,
  RegisterId,
  RegisterMeta,
  RegisterPhase,
  RegisterPhaseInput,
  RegisterSnapshot,
  RegisterWriteOptions,
  RuntimeValence,
  RuntimeValue,
  ScopeFrame,
} from './types'
import { LIMINALITY_ORDER, PHASE_ORDER, normalizeRegisterPhase } from './types'
import { cloneRuntimeValue, isRuntimeRecord, mergeRuntimeValues, nowIso, runtimeMagnitude } from './runtime-value'
import { $register } from '@spwashi/spw-seed'
import {
  isProtectedKey,
  planEviction,
  reportMemoryPressure,
  stripEarlyFacets,
  type EvictionPlan,
  type MemoryBudget,
  type MemoryPressureReport,
} from './memory-policy'

const DEFAULT_FOCUS_KEY = '"'
const HISTORY_KEYS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'] as const

function clamp01(value: number): number {
  /**
   * @spw:axis[quality=bone] - Normalization clamp for structural stability.
   */
  if (!Number.isFinite(value)) return 0
  if (value < 0) return 0
  if (value > 1) return 1
  return value
}

function cloneValence(valence: RuntimeValence[] | undefined): RuntimeValence[] {
  return valence ? [...valence] : []
}

function cloneRecord(
  record: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!record) return undefined
  const cloned: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(record)) {
    cloned[key] = cloneUnknown(value)
  }
  return cloned
}

function cloneUnknown(value: unknown): unknown {
  if (value === null || value === undefined || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(cloneUnknown)
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = cloneUnknown(v)
  }
  return out
}

function cloneSemanticFrames(
  frames: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  return cloneRecord(frames)
}

function clonePhaseEnvelope(phases: PhaseEnvelope | undefined): PhaseEnvelope | undefined {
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

function cloneAddress(address: RegisterAddress | undefined): RegisterAddress | undefined {
  if (!address) return undefined
  return { ...address }
}

export class RegisterBank {
  private readonly entries = new Map<RegisterId, RegisterEntry>()
  private readonly lensIndex = new Map<string, Set<RegisterId>>()
  /** Circular buffer of write timestamps per cell (last N) for frequency computation */
  private readonly writeTimestamps = new Map<string, number[]>()
  /** Exact adjacency for explicit `<>` relations (bidirectional). */
  private readonly couplingEdges = new Map<RegisterId, Set<RegisterId>>()
  private focusKey = $register`"`
  /** Optional substrate for event-driven processing. Opt-in: zero overhead when null. */
  private substrate: Substrate | null = null
  /** Soft memory budget; null = unlimited (default). */
  private memoryBudget: MemoryBudget | null = null

  /** @spw:axis[timing] - Window size for write cadence resolution. */
  private static readonly FREQUENCY_WINDOW_SIZE = 10

  constructor(initial: Record<string, RuntimeValue> = {}, substrate?: Substrate) {
    if (substrate) this.substrate = substrate
    this.ensureEntry(this.focusKey)
    for (const [key, value] of Object.entries(initial)) {
      this.set($register`${key}`, value, { source: 'init', force: true })
    }
  }

  /** Reconstruct a RegisterBank from a previously serialized snapshot. */
  static fromSnapshot(snapshot: RegisterSnapshot, substrate?: Substrate): RegisterBank {
    const bank = new RegisterBank({}, substrate)
    bank.restore(snapshot)
    return bank
  }

  /** Replace this bank's state with a lossless copy of `snapshot`. */
  restore(snapshot: RegisterSnapshot): void {
    this.entries.clear()
    this.lensIndex.clear()
    this.writeTimestamps.clear()
    this.couplingEdges.clear()

    for (const [rawKey, entry] of Object.entries(snapshot.entries)) {
      const key = rawKey as RegisterId
      const lenses = [...(entry.meta.lenses ?? [])]
      const restored: RegisterEntry = {
        key,
        value: cloneRuntimeValue(entry.value),
        meta: {
          ...entry.meta,
          key,
          descriptor: { ...entry.meta.descriptor },
          provenance: [...(entry.meta.provenance ?? [])],
          lenses,
          valence: cloneValence(entry.meta.valence),
          semanticFrames: cloneSemanticFrames(entry.meta.semanticFrames),
          phases: clonePhaseEnvelope(entry.meta.phases),
          address: cloneAddress(entry.meta.address),
        },
      }
      this.entries.set(key, restored)
      for (const lens of lenses) this.addLensIndex(lens, key)
    }

    for (const [lens, keys] of Object.entries(snapshot.lensIndex ?? {})) {
      for (const key of keys) {
        if (!this.entries.has(key)) continue
        this.addLensIndex(lens, key)
        const entry = this.entries.get(key)!
        entry.meta.lenses = this.pushLens(entry.meta.lenses, lens)
      }
    }

    for (const [rawKey, peers] of Object.entries(snapshot.couplingEdges ?? {})) {
      const key = rawKey as RegisterId
      if (!this.entries.has(key)) continue
      for (const peer of peers) {
        if (!this.entries.has(peer)) continue
        if (!this.couplingEdges.has(key)) this.couplingEdges.set(key, new Set())
        if (!this.couplingEdges.has(peer)) this.couplingEdges.set(peer, new Set())
        this.couplingEdges.get(key)!.add(peer)
        this.couplingEdges.get(peer)!.add(key)
      }
    }

    this.focusKey = snapshot.focusKey || $register`"`
    this.ensureEntry(this.focusKey)
    this.ensureEntry($register`"`)
    this.refreshCouplingDensities()
  }

  // ── Memory budget / pressure ───────────────────────────────

  /** Set or clear the soft memory budget (cost units + optional cell cap). */
  setMemoryBudget(budget: MemoryBudget | null): void {
    this.memoryBudget = budget
  }

  getMemoryBudget(): MemoryBudget | null {
    return this.memoryBudget
  }

  /** Snapshot pressure vs budget (does not mutate). */
  memoryPressure(): MemoryPressureReport {
    return reportMemoryPressure(this.entries, this.memoryBudget, this.focusKey)
  }

  /**
   * Plan facet strip + cell drops to meet budget. Dry-run safe.
   * Uses current budget when `budget` omitted.
   */
  planMemoryEviction(budget?: MemoryBudget): EvictionPlan | null {
    const b = budget ?? this.memoryBudget
    if (!b) return null
    return planEviction(this.entries, b, this.focusKey)
  }

  /**
   * Enforce memory budget: strip early facets (when evictable), then drop
   * low-priority unprotected cells. Returns the applied plan (empty if ok).
   */
  enforceMemoryBudget(budget?: MemoryBudget): EvictionPlan {
    const b = budget ?? this.memoryBudget
    if (!b) {
      return { facetEvictions: [], cellEvictions: [], projectedCost: 0, projectedCells: this.entries.size }
    }
    const plan = planEviction(this.entries, b, this.focusKey)
    this.applyEvictionPlan(plan)
    return plan
  }

  /**
   * Strip early phase facets on cells whose envelope is `evictable`.
   * Keeps the latest facet + current phase. Returns keys touched.
   */
  evictEarlyFacets(keys?: RegisterId[]): RegisterId[] {
    const targets = keys ?? [...this.entries.keys()]
    const touched: RegisterId[] = []
    for (const key of targets) {
      const entry = this.entries.get(key)
      if (!entry?.meta.phases?.evictable) continue
      if ((entry.meta.phases.facets.length ?? 0) <= 1) continue
      const { removed, meta } = stripEarlyFacets(entry.meta)
      if (!removed.length) continue
      entry.meta = meta as RegisterMeta
      touched.push(key)
      this.substrate?.emit({
        kind: 'write',
        key,
        value: entry.value,
        phase: entry.meta.phases?.current,
        source: 'evict:facets',
        at: nowIso(),
      })
    }
    return touched
  }

  /**
   * Drop unprotected cells whose liminality is at most `maxLiminality`
   * and whose lastUsed is older than `minAgeMs` (default 0 = any age).
   * Sorted by eviction score; capped by `limit`.
   */
  purgeColdCells(options: {
    maxLiminality?: Liminality
    minAgeMs?: number
    limit?: number
  } = {}): RegisterId[] {
    const maxLim = options.maxLiminality ?? 'local'
    const maxRank = LIMINALITY_ORDER.indexOf(maxLim)
    const minAge = options.minAgeMs ?? 0
    const limit = options.limit ?? 32
    const now = Date.now()
    const plan = planEviction(
      this.entries,
      {
        maxCost: 0,
        maxCells: 0,
        preferFacetEviction: false,
        maxEvictLiminality: maxLim,
      },
      this.focusKey,
      now,
    )
    const dropped: RegisterId[] = []
    for (const cell of plan.cellEvictions) {
      if (dropped.length >= limit) break
      const entry = this.entries.get(cell.key)
      if (!entry) continue
      const rank = LIMINALITY_ORDER.indexOf(entry.meta.liminality ?? 'local')
      if (rank > maxRank) continue
      const last = Date.parse(entry.meta.lastUsedAt)
      if (Number.isFinite(last) && now - last < minAge) continue
      if (this.deleteCell(cell.key)) dropped.push(cell.key)
    }
    return dropped
  }

  /** Mark phase envelope as facet-evictable under pressure. */
  setFacetEvictable(key: RegisterId, evictable = true): boolean {
    const entry = this.entries.get(key)
    if (!entry?.meta.phases) return false
    entry.meta.phases = { ...entry.meta.phases, evictable }
    return true
  }

  private applyEvictionPlan(plan: EvictionPlan): void {
    for (const f of plan.facetEvictions) {
      this.evictEarlyFacets([f.key])
    }
    for (const c of plan.cellEvictions) {
      this.deleteCell(c.key)
    }
  }

  /** Remove a cell and its coupling/lens indexes. Protected keys refuse. */
  deleteCell(key: RegisterId): boolean {
    if (isProtectedKey(key, this.focusKey)) {
      return false
    }
    const entry = this.entries.get(key)
    if (!entry) return false

    // Uncouple
    const peers = this.couplingEdges.get(key)
    if (peers) {
      for (const peer of peers) {
        this.couplingEdges.get(peer)?.delete(key)
        this.updateCoupling(peer)
      }
      this.couplingEdges.delete(key)
    }

    // Lens index cleanup
    for (const lens of entry.meta.lenses) {
      this.lensIndex.get(lens)?.delete(key)
    }

    this.entries.delete(key)
    this.writeTimestamps.delete(key)
    this.refreshCouplingDensities()

    this.substrate?.emit({
      kind: 'write',
      key,
      value: undefined,
      source: 'evict:cell',
      at: nowIso(),
    })
    return true
  }

  /** Attach a substrate for event-driven processing. */
  attachSubstrate(substrate: Substrate): void {
    this.substrate = substrate
  }

  /** Inspect the currently attached substrate, if any. */
  attachedSubstrate(): Substrate | null {
    return this.substrate
  }

  /** Detach the current substrate. */
  detachSubstrate(): Substrate | null {
    const prev = this.substrate
    this.substrate = null
    return prev
  }

  focus(key: RegisterId): void {
    this.ensureEntry(key)
    this.focusKey = key
  }

  getFocusKey(): RegisterId {
    return this.focusKey
  }

  listKeys(): RegisterId[] {
    return [...this.entries.keys()].sort((a, b) => a.localeCompare(b))
  }

  keysForLens(lens: string): RegisterId[] {
    const keys = this.lensIndex.get(lens)
    if (!keys) return []
    return [...keys].sort((a, b) => a.localeCompare(b))
  }

  set(key: RegisterId, value: RuntimeValue, options: RegisterWriteOptions = {}): boolean {
    const entry = this.ensureEntry(key)
    if (entry.meta.immutable && !options.force) {
      return false
    }

    const descriptor = options.descriptor
      ? {
        ...descriptorForKey(key),
        ...options.descriptor,
      }
      : descriptorForKey(key)

    const normalizedPhase = options.phase ? normalizeRegisterPhase(options.phase) : undefined
    const semanticFrames = cloneSemanticFrames(options.semanticFrames)
    const eventAt = nowIso()

    entry.value = cloneRuntimeValue(value)
    entry.meta = {
      ...entry.meta,
      descriptor,
      writes: entry.meta.writes + 1,
      lastUsedAt: eventAt,
      immutable: options.immutable ?? entry.meta.immutable,
      operator: options.operator,
      registerRole: options.registerRole,
      valence: cloneValence(options.valence),
      semanticFrames,
      liminality: options.liminality ?? entry.meta.liminality,
      provenance: this.pushProvenance(entry.meta.provenance, options.source ?? 'set'),
    }

    if (options.lenses) {
      for (const lens of options.lenses) {
        entry.meta.lenses = this.pushLens(entry.meta.lenses, lens)
        this.addLensIndex(lens, key)
      }
    }

    // Track write timestamp for frequency computation
    this.recordWriteTimestamp(key)

    // Phase enrichment — additive, monotonic in-place on existing cells
    if (normalizedPhase) {
      entry.meta.phases = this.advancePhase(
        entry.meta.phases,
        normalizedPhase,
        options.source ?? 'set',
        options.facetData,
        options.evictable,
      )

      entry.meta.address = {
        ...(entry.meta.address ?? { key }),
        key,
        operator: options.operator,
        phase: entry.meta.phases.current,
      }

      this.substrate?.emit({
        kind: 'phase-advance',
        key,
        value: entry.value,
        phase: normalizedPhase,
        source: options.source,
        operator: entry.meta.operator,
        valence: cloneValence(entry.meta.valence),
        registerRole: entry.meta.registerRole,
        semanticFrames: cloneSemanticFrames(entry.meta.semanticFrames),
        at: eventAt,
      })
    } else if (options.evictable !== undefined && entry.meta.phases) {
      entry.meta.phases = { ...entry.meta.phases, evictable: options.evictable }
    }

    // Substrate emission — event-driven processing
    this.substrate?.emit({
      kind: 'write',
      key,
      value: entry.value,
      phase: normalizedPhase,
      source: options.source,
      operator: entry.meta.operator,
      valence: cloneValence(entry.meta.valence),
      registerRole: entry.meta.registerRole,
      semanticFrames: cloneSemanticFrames(entry.meta.semanticFrames),
      at: eventAt,
    })

    return true
  }

  /**
   * Enrich a register cell's phase without changing its value.
   * Useful for progressive enrichment (e.g., lex → parse → semantic).
   * Monotonic: a shallower phase records its facet but never lowers `phases.current`.
   */
  enrichPhase(
    key: RegisterId,
    phase: RegisterPhaseInput,
    source?: string,
    data?: Record<string, unknown>,
    evictable?: boolean,
  ): boolean {
    const entry = this.entries.get(key)
    if (!entry) return false
    const normalizedPhase = normalizeRegisterPhase(phase)
    const eventAt = nowIso()

    entry.meta.phases = this.advancePhase(
      entry.meta.phases,
      normalizedPhase,
      source ?? `enrich:${normalizedPhase}`,
      data,
      evictable,
    )
    entry.meta.address = {
      ...(entry.meta.address ?? { key }),
      key,
      phase: entry.meta.phases.current,
    }
    entry.meta.lastUsedAt = eventAt

    this.substrate?.emit({
      kind: 'phase-advance',
      key,
      value: entry.value,
      phase: normalizedPhase,
      source: source ?? `enrich:${normalizedPhase}`,
      operator: entry.meta.operator,
      valence: cloneValence(entry.meta.valence),
      registerRole: entry.meta.registerRole,
      semanticFrames: cloneSemanticFrames(entry.meta.semanticFrames),
      at: eventAt,
    })

    return true
  }

  /**
   * Return the current phase of a register cell, or undefined if unphased.
   */
  phaseOf(key: RegisterId): RegisterPhase | undefined {
    return this.entries.get(key)?.meta.phases?.current
  }

  get(key: RegisterId = this.focusKey): RuntimeValue {
    const entry = this.ensureEntry(key)
    // LRU touch — guides cold purge under memory pressure
    entry.meta.lastUsedAt = nowIso()
    return cloneRuntimeValue(entry.value)
  }

  /** Touch lastUsedAt without reading value (working-set pin). */
  touch(key: RegisterId): boolean {
    const entry = this.entries.get(key)
    if (!entry) return false
    entry.meta.lastUsedAt = nowIso()
    return true
  }

  extract(value: RuntimeValue, source = 'extract'): boolean {
    const wroteActive = this.set(this.focusKey, value, { source })
    this.set($register`"`, value, { source: `${source}:default`, force: true })
    this.rotateHistory(value, source)
    return wroteActive
  }

  deposit(key: RegisterId = this.focusKey): RuntimeValue {
    const entry = this.ensureEntry(key)
    entry.meta.lastUsedAt = nowIso()
    entry.meta.provenance = this.pushProvenance(entry.meta.provenance, 'deposit')
    return cloneRuntimeValue(entry.value)
  }

  access(base: RuntimeValue, path: string[]): RuntimeValue {
    let current: RuntimeValue = cloneRuntimeValue(base)

    for (const segment of path) {
      if (current === undefined || current === null) {
        return undefined
      }

      if (Array.isArray(current)) {
        const index = Number.parseInt(segment, 10)
        if (!Number.isFinite(index)) return undefined
        current = current[index]
        continue
      }

      if (isRuntimeRecord(current)) {
        current = current[segment]
        continue
      }

      return undefined
    }

    return cloneRuntimeValue(current)
  }

  resonate(name: RegisterId, value: RuntimeValue, tag?: string, options: RegisterWriteOptions = {}): boolean {
    const lens = tag ?? 'default'
    const resonated = this.set(name, value, {
      ...options,
      source: `resonate:${lens}`,
      descriptor: descriptorForKey('#'),
      force: true,
    })

    if (resonated) {
      const entry = this.ensureEntry(name)
      entry.meta.lenses = this.pushLens(entry.meta.lenses, lens)
      this.addLensIndex(lens, name)
    }

    return resonated
  }

  observe(observer: string, value: RuntimeValue, options: RegisterWriteOptions = {}): ScopeFrame {
    const frame: ScopeFrame = {
      observer,
      value: cloneRuntimeValue(value),
      capturedAt: nowIso(),
    }

    this.set($register`@`, frame, {
      ...options,
      source: `observe:${observer}`,
      descriptor: descriptorForKey('@'),
      force: true,
    })

    return frame
  }

  confluent(name: RegisterId, sources: RuntimeValue[], options: RegisterWriteOptions = {}): RuntimeValue {
    const merged = sources.reduce<RuntimeValue>((acc, item) => mergeRuntimeValues(acc, item), undefined)
    this.set(name, merged, {
      ...options,
      source: 'confluent',
      descriptor: descriptorForKey('&'),
      force: true,
    })
    return cloneRuntimeValue(merged)
  }

  materialize(name: RegisterId): RegisterMeta | undefined {
    const entry = this.entries.get(name)
    if (!entry) return undefined
    return {
      ...entry.meta,
      descriptor: { ...entry.meta.descriptor },
      provenance: [...entry.meta.provenance],
      lenses: [...entry.meta.lenses],
      valence: cloneValence(entry.meta.valence),
      semanticFrames: cloneSemanticFrames(entry.meta.semanticFrames),
      phases: clonePhaseEnvelope(entry.meta.phases),
      address: cloneAddress(entry.meta.address),
    }
  }

  measure(name: RegisterId, scale = 1): number {
    const entry = this.entries.get(name)
    if (entry) {
      entry.meta.measureDepth = (entry.meta.measureDepth ?? 0) + 1
    }
    const value = this.get(name)
    const denominator = scale > 0 ? scale : 1
    return clamp01(runtimeMagnitude(value) / denominator)
  }

  // ── Liminality ──────────────────────────────────────────────

  /** Promote a cell's liminality (local→liminal→visible→global). Returns new level or undefined if cell doesn't exist. */
  promote(key: RegisterId): Liminality | undefined {
    const entry = this.entries.get(key)
    if (!entry) return undefined
    const current = entry.meta.liminality ?? LIMINALITY_ORDER[0]
    const currentIndex = LIMINALITY_ORDER.indexOf(current)
    const next = LIMINALITY_ORDER[Math.min(currentIndex + 1, LIMINALITY_ORDER.length - 1)]
    entry.meta.liminality = next
    return next
  }

  /** Demote a cell's liminality (global→visible→liminal→local). Returns new level or undefined if cell doesn't exist. */
  demote(key: RegisterId): Liminality | undefined {
    const entry = this.entries.get(key)
    if (!entry) return undefined
    const current = entry.meta.liminality ?? LIMINALITY_ORDER[0]
    const currentIndex = LIMINALITY_ORDER.indexOf(current)
    const next = LIMINALITY_ORDER[Math.max(currentIndex - 1, 0)]
    entry.meta.liminality = next
    return next
  }

  frequencyOf(key: RegisterId): number | undefined {
    return this.entries.get(key)?.meta.frequency
  }

  // ── Marks ──────────────────────────────────────────────────

  /**
   * Register a named positional mark — Vim `'a` equivalent.
   * Stores the value at a mark-prefixed register key.
   */
  markPosition(name: string, value: RuntimeValue, options: RegisterWriteOptions = {}): void {
    const markKey = $register`mark:${name}`
    const eventAt = nowIso()
    this.set(markKey, value, {
      ...options,
      source: `mark:${name}`,
      descriptor: { name: `Mark ${name}`, accessMode: 'structural', containerAffinity: 'value' },
      force: true,
    })

    // Substrate emission (mark-specific, in addition to write from set())
    this.substrate?.emit({
      kind: 'mark',
      key: markKey,
      value,
      source: `mark:${name}`,
      operator: options.operator,
      valence: cloneValence(options.valence),
      registerRole: options.registerRole,
      semanticFrames: cloneSemanticFrames(options.semanticFrames),
      at: eventAt,
    })
  }

  getMark(name: string): RuntimeValue {
    return this.get($register`mark:${name}`)
  }

  // ── Explicit relations ─────────────────────────────────────

  /**
   * Register a coupling edge between two cells. Adjacency is bidirectional
   * and idempotent, while each invocation remains visible as an event.
   * The current edge is created only by the explicit `<>` relation operator.
   * Boundary observations remain on their own ONF nodes; copying a single
   * boundary kind onto endpoints would lose information when a cell has
   * multiple differently described edges.
   */
  couple(keyA: RegisterId, keyB: RegisterId): void {
    this.ensureEntry(keyA)
    this.ensureEntry(keyB)

    if (!this.couplingEdges.has(keyA)) this.couplingEdges.set(keyA, new Set())
    if (!this.couplingEdges.has(keyB)) this.couplingEdges.set(keyB, new Set())

    this.couplingEdges.get(keyA)!.add(keyB)
    this.couplingEdges.get(keyB)!.add(keyA)

    // Update normalized coupling on both cells
    this.updateCoupling(keyA)
    this.updateCoupling(keyB)

    // Substrate emission
    this.substrate?.emit({
      kind: 'couple',
      key: keyA,
      value: this.get(keyA),
      coupledWith: keyB,
      operator: this.entries.get(keyA)?.meta.operator,
      valence: cloneValence(this.entries.get(keyA)?.meta.valence),
      registerRole: this.entries.get(keyA)?.meta.registerRole,
      semanticFrames: cloneSemanticFrames(this.entries.get(keyA)?.meta.semanticFrames),
      at: nowIso(),
    })
  }

  /** Return a sorted copy of the exact peers related to `key`. */
  coupledKeys(key: RegisterId): RegisterId[] {
    const peers = this.couplingEdges.get(key)
    return peers ? [...peers].sort((a, b) => a.localeCompare(b)) : []
  }

  couplingOf(key: RegisterId): number | undefined {
    return this.entries.get(key)?.meta.coupling
  }

  snapshot(): RegisterSnapshot {
    const entries: RegisterSnapshot['entries'] = {}
    const lensIndex: RegisterSnapshot['lensIndex'] = {}
    const couplingEdges: RegisterSnapshot['couplingEdges'] = {}

    for (const [key, entry] of this.entries.entries()) {
      entries[key] = {
        key,
        value: cloneRuntimeValue(entry.value),
        meta: {
          ...entry.meta,
          descriptor: { ...entry.meta.descriptor },
          provenance: [...entry.meta.provenance],
          lenses: [...entry.meta.lenses],
          valence: cloneValence(entry.meta.valence),
          semanticFrames: cloneSemanticFrames(entry.meta.semanticFrames),
          phases: clonePhaseEnvelope(entry.meta.phases),
          address: cloneAddress(entry.meta.address),
        },
      }
    }

    for (const [lens, keys] of this.lensIndex.entries()) {
      lensIndex[lens] = [...keys].sort((a, b) => a.localeCompare(b))
    }

    for (const key of this.entries.keys()) {
      couplingEdges[key] = this.coupledKeys(key)
    }

    return {
      focusKey: this.focusKey,
      entries,
      lensIndex,
      couplingEdges,
    }
  }

  private rotateHistory(value: RuntimeValue, source: string): void {
    for (let index = HISTORY_KEYS.length - 1; index > 0; index -= 1) {
      const currentKey = HISTORY_KEYS[index]
      const previousKey = HISTORY_KEYS[index - 1]
      const previousValue = this.entries.get($register`${previousKey}`)?.value
      this.set($register`${currentKey}`, previousValue, {
        source: `${source}:history`,
        force: true,
      })
    }

    this.set($register`${HISTORY_KEYS[0]}`, value, {
      source: `${source}:history`,
      force: true,
    })
  }

  private ensureEntry(key: RegisterId): RegisterEntry {
    const existing = this.entries.get(key)
    if (existing) {
      return existing
    }

    const descriptor = descriptorForKey(key)
    const entry: RegisterEntry = {
      key,
      value: undefined,
      meta: {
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
      },
    }

    this.entries.set(key, entry)
    this.refreshCouplingDensities()
    return entry
  }

  private pushProvenance(provenance: string[], source: string): string[] {
    const next = [...provenance, source]
    /** @spw:axis[stability] - Fixed-depth provenance for memory bound. */
    if (next.length <= 16) return next
    return next.slice(next.length - 16)
  }

  private pushLens(lenses: string[], lens: string): string[] {
    if (lenses.includes(lens)) return lenses
    return [...lenses, lens]
  }

  private addLensIndex(lens: string, key: RegisterId): void {
    const bucket = this.lensIndex.get(lens) ?? new Set<RegisterId>()
    bucket.add(key)
    this.lensIndex.set(lens, bucket)
  }

  /**
   * Advance (or create) a phase envelope — in-place, additive, monotonic.
   * A shallower phase records its facet but never lowers `current`.
   */
  private advancePhase(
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

  /** Record a write timestamp and recompute write frequency for a cell. */
  private recordWriteTimestamp(key: RegisterId): void {
    const now = Date.now()
    let timestamps = this.writeTimestamps.get(key)
    if (!timestamps) {
      timestamps = []
      this.writeTimestamps.set(key, timestamps)
    }

    timestamps.push(now)
    // Keep only the last N timestamps (circular buffer)
    if (timestamps.length > RegisterBank.FREQUENCY_WINDOW_SIZE) {
      timestamps.splice(0, timestamps.length - RegisterBank.FREQUENCY_WINDOW_SIZE)
    }

    // Compute frequency: writes per second over the window
    const entry = this.entries.get(key)
    if (entry && timestamps.length >= 2) {
      const windowMs = now - timestamps[0]
      entry.meta.frequency = windowMs > 0
        ? (timestamps.length - 1) / (windowMs / 1000)
        : 0
    }
  }

  /** Recompute normalized coupling for a cell based on its edge count. */
  private updateCoupling(key: RegisterId): void {
    const entry = this.entries.get(key)
    if (!entry) return
    const edges = this.couplingEdges.get(key)
    const edgeCount = edges ? edges.size : 0
    const totalCells = Math.max(this.entries.size - 1, 1) // exclude self
    entry.meta.coupling = clamp01(edgeCount / totalCells)
  }

  /** Keep the derived density current when the register population changes. */
  private refreshCouplingDensities(): void {
    for (const key of this.entries.keys()) {
      this.updateCoupling(key)
    }
  }
}
