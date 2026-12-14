import { $register } from '@spwashi/spw-seed'
import type { Substrate } from '../pipeline/substrate'
import {
  isProtectedKey,
  planEviction,
  reportMemoryPressure,
  stripEarlyFacets,
  type EvictionPlan,
  type MemoryBudget,
  type MemoryPressureReport,
} from './memory-policy'
import {
  advancePhaseEnvelope,
  clamp01,
  cloneRegisterMeta,
  cloneSemanticFrames,
  cloneValence,
  computeCouplingDensity,
  createInitialMeta,
  hydrateRegisterSnapshot,
  pushLens,
  pushProvenance,
  serializeRegisterSnapshot,
} from './register-meta'
import { cloneRuntimeValue, isRuntimeRecord, isScopeFrame, mergeRuntimeValues, nowIso, runtimeMagnitude } from './runtime-value'
import { descriptorForKey } from './type-affinities'
import type {
  Liminality,
  RegisterEntry,
  RegisterId,
  RegisterMeta,
  RegisterPhase,
  RegisterPhaseInput,
  RegisterSnapshot,
  RegisterWriteOptions,
  RuntimeValue,
  ScopeFrame,
} from './types'
import { LIMINALITY_ORDER, normalizeRegisterPhase } from './types'

const HISTORY_KEYS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'] as const

export class RegisterBank {
  private readonly entries = new Map<RegisterId, RegisterEntry>()
  private readonly lensIndex = new Map<string, Set<RegisterId>>()
  /** Circular buffer of write timestamps per cell (last N) for frequency computation. */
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

  // ── Lifecycle & snapshots ──────────────────────────────────

  /** Reconstruct a RegisterBank from a previously serialized snapshot. */
  static fromSnapshot(snapshot: RegisterSnapshot, substrate?: Substrate): RegisterBank {
    const bank = new RegisterBank({}, substrate)
    bank.restore(snapshot)
    return bank
  }

  /** Replace this bank's state with a lossless copy of `snapshot`. */
  restore(snapshot: RegisterSnapshot): void {
    this.writeTimestamps.clear()
    hydrateRegisterSnapshot(
      { entries: this.entries, lensIndex: this.lensIndex, couplingEdges: this.couplingEdges },
      snapshot,
    )
    this.focusKey = snapshot.focusKey || $register`"`
    this.ensureEntry(this.focusKey)
    this.ensureEntry($register`"`)
    this.refreshCouplingDensities()
  }

  snapshot(): RegisterSnapshot {
    return serializeRegisterSnapshot(
      { entries: this.entries, lensIndex: this.lensIndex, couplingEdges: this.couplingEdges },
      this.focusKey,
    )
  }

  // ── Memory budget & eviction ───────────────────────────────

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

  /** Plan facet strip + cell drops to meet budget. Dry-run safe. */
  planMemoryEviction(budget?: MemoryBudget): EvictionPlan | null {
    const b = budget ?? this.memoryBudget
    return b ? planEviction(this.entries, b, this.focusKey) : null
  }

  /** Enforce memory budget: strip early facets (when evictable), then drop low-priority unprotected cells. */
  enforceMemoryBudget(budget?: MemoryBudget): EvictionPlan {
    const b = budget ?? this.memoryBudget
    if (!b) {
      return { facetEvictions: [], cellEvictions: [], projectedCost: 0, projectedCells: this.entries.size }
    }
    const plan = planEviction(this.entries, b, this.focusKey)
    this.applyEvictionPlan(plan)
    return plan
  }

  /** Strip early phase facets on cells whose envelope is `evictable`. Keeps highest-phase facet. */
  evictEarlyFacets(keys?: RegisterId[]): RegisterId[] {
    const targets = keys ?? [...this.entries.keys()]
    const touched: RegisterId[] = []
    for (const key of targets) {
      const entry = this.entries.get(key)
      if (!entry?.meta.phases?.evictable || entry.meta.phases.facets.length <= 1) continue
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

  /** Drop unprotected cold cells up to `maxLiminality` and `limit`, older than `minAgeMs`. */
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
      { maxCost: 0, maxCells: 0, preferFacetEviction: false, maxEvictLiminality: maxLim },
      this.focusKey,
      now,
    )
    const dropped: RegisterId[] = []
    for (const cell of plan.cellEvictions) {
      if (dropped.length >= limit) break
      const entry = this.entries.get(cell.key)
      if (!entry) continue
      if (LIMINALITY_ORDER.indexOf(entry.meta.liminality ?? 'local') > maxRank) continue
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
    for (const f of plan.facetEvictions) this.evictEarlyFacets([f.key])
    for (const c of plan.cellEvictions) this.deleteCell(c.key)
  }

  /** Remove a cell and its coupling/lens indexes. Protected keys refuse. */
  deleteCell(key: RegisterId): boolean {
    if (isProtectedKey(key, this.focusKey)) return false
    const entry = this.entries.get(key)
    if (!entry) return false

    const peers = this.couplingEdges.get(key)
    if (peers) {
      for (const peer of peers) {
        this.couplingEdges.get(peer)?.delete(key)
        this.updateCoupling(peer)
      }
      this.couplingEdges.delete(key)
    }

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

  // ── Substrate & addressing ─────────────────────────────────

  attachSubstrate(substrate: Substrate): void {
    this.substrate = substrate
  }

  attachedSubstrate(): Substrate | null {
    return this.substrate
  }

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
    return keys ? [...keys].sort((a, b) => a.localeCompare(b)) : []
  }

  // ── Read, write, and phase enrichment ──────────────────────

  set(key: RegisterId, value: RuntimeValue, options: RegisterWriteOptions = {}): boolean {
    const entry = this.ensureEntry(key)
    if (entry.meta.immutable && !options.force) return false

    const descriptor = options.descriptor
      ? { ...descriptorForKey(key), ...options.descriptor }
      : descriptorForKey(key)

    const normalizedPhase = options.phase ? normalizeRegisterPhase(options.phase) : undefined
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
      semanticFrames: cloneSemanticFrames(options.semanticFrames),
      liminality: options.liminality ?? entry.meta.liminality,
      provenance: pushProvenance(entry.meta.provenance, options.source ?? 'set'),
    }

    if (options.lenses) {
      for (const lens of options.lenses) {
        entry.meta.lenses = pushLens(entry.meta.lenses, lens)
        this.addLensIndex(lens, key)
      }
    }

    this.recordWriteTimestamp(key)

    if (normalizedPhase) {
      entry.meta.phases = advancePhaseEnvelope(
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
      this.emitRegisterEvent('phase-advance', key, entry, normalizedPhase, options.source, eventAt)
    } else if (options.evictable !== undefined && entry.meta.phases) {
      entry.meta.phases = { ...entry.meta.phases, evictable: options.evictable }
    }

    this.emitRegisterEvent('write', key, entry, normalizedPhase, options.source, eventAt)
    return true
  }

  /**
   * Enrich a register cell's phase without changing its value.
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
    const resolvedSource = source ?? `enrich:${normalizedPhase}`

    entry.meta.phases = advancePhaseEnvelope(entry.meta.phases, normalizedPhase, resolvedSource, data, evictable)
    entry.meta.address = {
      ...(entry.meta.address ?? { key }),
      key,
      phase: entry.meta.phases.current,
    }
    entry.meta.lastUsedAt = eventAt

    this.emitRegisterEvent('phase-advance', key, entry, normalizedPhase, resolvedSource, eventAt)
    return true
  }

  /** Return the current phase of a register cell, or undefined if unphased. */
  phaseOf(key: RegisterId): RegisterPhase | undefined {
    return this.entries.get(key)?.meta.phases?.current
  }

  get(key: RegisterId = this.focusKey): RuntimeValue {
    const entry = this.ensureEntry(key)
    entry.meta.lastUsedAt = nowIso()
    return cloneRuntimeValue(entry.value)
  }

  /** Non-mutating read: clones the cell's value without creating an entry or bumping LRU recency. */
  peek(key: RegisterId = this.focusKey): RuntimeValue {
    const entry = this.entries.get(key)
    return entry ? cloneRuntimeValue(entry.value) : undefined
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
    entry.meta.provenance = pushProvenance(entry.meta.provenance, 'deposit')
    return cloneRuntimeValue(entry.value)
  }

  access(base: RuntimeValue, path: string[]): RuntimeValue {
    let current: RuntimeValue = cloneRuntimeValue(base)
    for (const [indexInPath, segment] of path.entries()) {
      if (current === undefined || current === null) return undefined
      if (Array.isArray(current)) {
        if (!/^(0|[1-9]\d*)$/.test(segment)) return undefined
        const index = Number(segment)
        current = current[index]
        continue
      }
      if (isScopeFrame(current)) {
        if (segment !== 'observer' && segment !== 'value' && segment !== 'capturedAt') return undefined
        current = current[segment]
        continue
      }
      if (isRuntimeRecord(current)) {
        // A scene or simple subject has a surface spelling when selected
        // directly. Further role steps address its quoted interior.
        let key = segment
        if (current.quotation === 'spw.form/1' && indexInPath < path.length - 1) {
          if (segment === 'scope' || segment === 'scene') key = 'sceneForm'
          if (segment === 'subject' && typeof current.subject === 'string') key = 'subjectForm'
        }
        if (!Object.prototype.hasOwnProperty.call(current, key)) return undefined
        current = current[key]
        continue
      }
      return undefined
    }
    return cloneRuntimeValue(current)
  }

  // ── Semantic operations, liminality, marks, and coupling ───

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
      entry.meta.lenses = pushLens(entry.meta.lenses, lens)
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
    return entry ? cloneRegisterMeta(entry.meta) : undefined
  }

  measure(name: RegisterId, scale = 1): number {
    const entry = this.entries.get(name)
    if (entry) entry.meta.measureDepth = (entry.meta.measureDepth ?? 0) + 1
    const value = this.get(name)
    const denominator = scale > 0 ? scale : 1
    return clamp01(runtimeMagnitude(value) / denominator)
  }

  /** Promote a cell's liminality (local→liminal→visible→global). */
  promote(key: RegisterId): Liminality | undefined {
    const entry = this.entries.get(key)
    if (!entry) return undefined
    const currentIndex = LIMINALITY_ORDER.indexOf(entry.meta.liminality ?? LIMINALITY_ORDER[0])
    const next = LIMINALITY_ORDER[Math.min(currentIndex + 1, LIMINALITY_ORDER.length - 1)]
    entry.meta.liminality = next
    return next
  }

  /** Demote a cell's liminality (global→visible→liminal→local). */
  demote(key: RegisterId): Liminality | undefined {
    const entry = this.entries.get(key)
    if (!entry) return undefined
    const currentIndex = LIMINALITY_ORDER.indexOf(entry.meta.liminality ?? LIMINALITY_ORDER[0])
    const next = LIMINALITY_ORDER[Math.max(currentIndex - 1, 0)]
    entry.meta.liminality = next
    return next
  }

  frequencyOf(key: RegisterId): number | undefined {
    return this.entries.get(key)?.meta.frequency
  }

  /** Register a named positional mark (Vim `'a` equivalent). */
  markPosition(name: string, value: RuntimeValue, options: RegisterWriteOptions = {}): void {
    const markKey = $register`mark:${name}`
    const eventAt = nowIso()
    this.set(markKey, value, {
      ...options,
      source: `mark:${name}`,
      descriptor: { name: `Mark ${name}`, accessMode: 'structural', containerAffinity: 'value' },
      force: true,
    })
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

  /** Register a bidirectional, idempotent `<>` coupling edge between two cells. */
  couple(keyA: RegisterId, keyB: RegisterId): void {
    this.ensureEntry(keyA)
    this.ensureEntry(keyB)

    if (!this.couplingEdges.has(keyA)) this.couplingEdges.set(keyA, new Set())
    if (!this.couplingEdges.has(keyB)) this.couplingEdges.set(keyB, new Set())

    this.couplingEdges.get(keyA)!.add(keyB)
    this.couplingEdges.get(keyB)!.add(keyA)

    this.updateCoupling(keyA)
    this.updateCoupling(keyB)

    const metaA = this.entries.get(keyA)?.meta
    this.substrate?.emit({
      kind: 'couple',
      key: keyA,
      value: this.get(keyA),
      coupledWith: keyB,
      operator: metaA?.operator,
      valence: cloneValence(metaA?.valence),
      registerRole: metaA?.registerRole,
      semanticFrames: cloneSemanticFrames(metaA?.semanticFrames),
      at: nowIso(),
    })
  }

  coupledKeys(key: RegisterId): RegisterId[] {
    const peers = this.couplingEdges.get(key)
    return peers ? [...peers].sort((a, b) => a.localeCompare(b)) : []
  }

  couplingOf(key: RegisterId): number | undefined {
    return this.entries.get(key)?.meta.coupling
  }

  // ── Private helpers ────────────────────────────────────────

  private emitRegisterEvent(
    kind: 'write' | 'phase-advance',
    key: RegisterId,
    entry: RegisterEntry,
    phase: RegisterPhase | undefined,
    source: string | undefined,
    at: string,
  ): void {
    this.substrate?.emit({
      kind,
      key,
      value: entry.value,
      phase,
      source,
      operator: entry.meta.operator,
      valence: cloneValence(entry.meta.valence),
      registerRole: entry.meta.registerRole,
      semanticFrames: cloneSemanticFrames(entry.meta.semanticFrames),
      at,
    })
  }

  private rotateHistory(value: RuntimeValue, source: string): void {
    for (let index = HISTORY_KEYS.length - 1; index > 0; index -= 1) {
      const currentKey = HISTORY_KEYS[index]
      const previousKey = HISTORY_KEYS[index - 1]
      const previousValue = this.entries.get($register`${previousKey}`)?.value
      this.set($register`${currentKey}`, previousValue, { source: `${source}:history`, force: true })
    }
    this.set($register`${HISTORY_KEYS[0]}`, value, { source: `${source}:history`, force: true })
  }

  private ensureEntry(key: RegisterId): RegisterEntry {
    const existing = this.entries.get(key)
    if (existing) return existing

    const entry: RegisterEntry = {
      key,
      value: undefined,
      meta: createInitialMeta(key, descriptorForKey(key)),
    }
    this.entries.set(key, entry)
    this.refreshCouplingDensities()
    return entry
  }

  private addLensIndex(lens: string, key: RegisterId): void {
    const bucket = this.lensIndex.get(lens) ?? new Set<RegisterId>()
    bucket.add(key)
    this.lensIndex.set(lens, bucket)
  }

  private recordWriteTimestamp(key: RegisterId): void {
    const now = Date.now()
    let timestamps = this.writeTimestamps.get(key)
    if (!timestamps) {
      timestamps = []
      this.writeTimestamps.set(key, timestamps)
    }
    timestamps.push(now)
    if (timestamps.length > RegisterBank.FREQUENCY_WINDOW_SIZE) {
      timestamps.splice(0, timestamps.length - RegisterBank.FREQUENCY_WINDOW_SIZE)
    }
    const entry = this.entries.get(key)
    if (entry && timestamps.length >= 2) {
      const windowMs = now - timestamps[0]!
      entry.meta.frequency = windowMs > 0 ? (timestamps.length - 1) / (windowMs / 1000) : 0
    }
  }

  private updateCoupling(key: RegisterId): void {
    const entry = this.entries.get(key)
    if (!entry) return
    const edgeCount = this.couplingEdges.get(key)?.size ?? 0
    entry.meta.coupling = computeCouplingDensity(edgeCount, this.entries.size)
  }

  private refreshCouplingDensities(): void {
    for (const key of this.entries.keys()) {
      this.updateCoupling(key)
    }
  }
}
