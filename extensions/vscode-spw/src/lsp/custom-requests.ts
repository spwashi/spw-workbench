import {
  SPW_WORKSPACE_MANIFEST_METHOD_V1,
  parseSpwWorkspaceManifestV1,
  type SpwWorkspaceManifestV1,
  type SpwWorkspaceRootEvidence,
  type SpwWorkspaceRootSource,
} from '@spwashi/spw-lsp/workspace-protocol'

export type SpwWorkspaceManifest = SpwWorkspaceManifestV1
export type SpwWorkspaceRootEntry = SpwWorkspaceRootEvidence
export type { SpwWorkspaceRootSource }

/** Kinds this client can draw. `apposition` is a named `~#name(reading)`; `lens` is the `#:` particle. */
const SPW_ANNOTATION_KINDS = ['topic', 'lens', 'intent', 'anchor', 'prompt_root', 'apposition'] as const
export type SpwAnnotationKind = typeof SPW_ANNOTATION_KINDS[number]
export type SpwMaterializationState = 'priming' | 'concept' | 'frame' | 'body'

export interface SpwAnnotationRecord {
  uri: string
  line: number
  kind: SpwAnnotationKind
  name: string
  /** The reading an `apposition` carries. */
  body?: string
  sectionLabel?: string
  framePath: string[]
}

export interface SpwResonanceEdge {
  channel: string
  strength: number
  targetUri: string
}

export interface SpwWorkspaceTemperatureEntry {
  uri: string
  /** How recently the surface was read (retention class). */
  tier: string
  /** requestEpoch − lastAccessEpoch */
  accessAgeRequests: number
  writeCount: number
  /** What the surface is made of: whether its content keeps or expires. */
  volatility?: 'volatile' | 'settled' | 'durable'
  /** Aspect (`~#`) marks as a share of all particle marks, 0–1. */
  aspectShare?: number
}

/** An observation about where this session's attention went. */
export interface SpwAttentionNote {
  kind: 'returning' | 'churning' | 'wrote-without-return' | 'expired-view'
  uri: string
  detail: string
}

/** Surfaces grouped by what their shape makes them. */
export interface SpwSignatureFamily {
  archetype: 'index' | 'working-state' | 'classified' | 'plain'
  volatility: 'volatile' | 'settled' | 'durable'
  uris: string[]
}

export interface SpwCacheLayerCard {
  surface?: 'cache.layer/1'
  plane: 'editor_probe_cache' | 'lsp_session_reflection' | 'runtime_cache' | 'corpus_memo'
  present: boolean
  source: string
  omission?: string
  next?: string
  stats?: Record<string, number | string | boolean | undefined>
}

export interface SpwCacheReflection {
  plane?: 'lsp_session_reflection'
  layers?: SpwCacheLayerCard[]
  beat: number
  tracked: number
  /** Share of all opens spent on the single most-visited surface, 0–1. */
  concentration: number
  notes: SpwAttentionNote[]
  families: SpwSignatureFamily[]
}

/** A surface and how many others depend on it. */
export interface SpwReferenceGraphEntry {
  path: string
  inbound: number
  outbound: number
  referrers: string[]
}

export interface SpwReferenceGraph {
  surfaces: number
  edges: number
  hubs: SpwReferenceGraphEntry[]
  orphans: string[]
  external: number
  unresolved: number
  dualReadSpw: string
}

export interface SpwWorkspaceTemperature {
  entries: SpwWorkspaceTemperatureEntry[]
  dualReadSpw: string
}

export interface SpwRegisterEntry {
  name: string
  phase: number
  fileUri: string
  value?: unknown
  provenance?: string[]
}

export interface SpwRegisterSnapshot {
  registers: SpwRegisterEntry[]
  timestamp: number
  fileUri: string
}

export interface SpwOperatorFrequencyEntry {
  operator: string
  count: number
  percent: number
}

export interface SpwOperatorFrequencyResult {
  target: string
  dominantOperator: string | null
  entries: SpwOperatorFrequencyEntry[]
}

export interface SpwPosition {
  line: number
  character: number
}

export interface SpwPhaseContextResult {
  phase: number | null
  sigil: string | null
  materializationState: SpwMaterializationState | null
}

export interface SpwContextAtPositionResult {
  framePath: string[]
  ambientBraids: string[]
  localBraids: string[]
  enteredFrame: string | null
  deltaBraids: string[]
}

export interface SpwCustomRequestMap {
  'spw/annotations': {
    params: Record<string, never>
    result: SpwAnnotationRecord[]
  }
  'spw/resonance': {
    params: { uri: string }
    result: SpwResonanceEdge[]
  }
  'spw/workspaceTemperature': {
    params: Record<string, never>
    result: SpwWorkspaceTemperature
  }
  'spw/cacheReflection': {
    params: Record<string, never>
    result: SpwCacheReflection
  }
  'spw/referenceGraph': {
    params: Record<string, never>
    result: SpwReferenceGraph
  }
  'spw/corpus': {
    params: Record<string, never>
    result: SpwReferenceGraph
  }
  'spw/registerSnapshot': {
    params: { uri: string }
    result: SpwRegisterSnapshot
  }
  'spw/operatorFrequency': {
    params: { uri?: string, root?: string }
    result: SpwOperatorFrequencyResult
  }
  'spw/phaseContext': {
    params: { uri: string, position: SpwPosition }
    result: SpwPhaseContextResult
  }
  'spw/contextAtPosition': {
    params: { uri: string, position: SpwPosition }
    result: SpwContextAtPositionResult | null
  }
  'spw/workspaceManifest/v1': {
    params: Record<string, never>
    result: SpwWorkspaceManifest
  }
  'spw/formSequence': {
    params: { notation?: string, catalog?: boolean }
    result: {
      notation: string
      steps: Array<{ surface: string, op: string, label?: string, tag?: string }>
      terminal: string
      catalog?: Array<{ id: string, surface: string, role: string }>
    }
  }
  'spw/geometry': {
    params: { uri?: string, text?: string }
    result: {
      uri: string | null
      version: string
      braces: {
        kinds: Record<string, number>
        coupleOps: number
        medials: number
        shells: number
        channels: string[]
        signature: string
      }
      operators: Array<{ sigil: string, count: number, percent: number, role: string }>
      nesting: { maxDepth: number, openBalance: number, deepLines: number }
      lessons: string[]
    }
  }
  'spw/formContext': {
    params: { uri: string, position: SpwPosition }
    result: {
      ok: boolean
      reason?: string
      uri?: string
      revision?: number | null
      offset?: number
      nodeType?: string | null
      label?: string | null
      labelPosition?: {
        site: string
        liminal: string
        boundary?: string
        depth?: number
      } | null
      surface?: { start: number, end: number } | null
      surfaceText?: string | null
      coupling?: {
        kind: string
        form: 'boundary' | 'operator'
        surface: string
        occupancy?: 'empty' | 'inhabited'
        payload?: string
        arity?: number
        empty: boolean
        coupleVsCapsule: string
      } | null
      mobility?: Array<{
        ruleId: string
        name: string
        status: string
        motion: string
        gated: 'pass' | 'fail' | 'conceptual'
        reason?: string
        preview?: string
        rewrite: { before: string, after: string }
      }>
      conceptual?: Array<{
        ruleId: string
        name: string
        status: string
        gated: 'pass' | 'fail' | 'conceptual'
        reason?: string
        rewrite: { before: string, after: string }
      }>
    }
  }
}

export const SPW_INDEX_UPDATED_NOTIFICATION = 'spw/indexUpdated' as const

export interface SpwIndexUpdatedNotification {
  revision: number
  reason?: string
}

export type SpwCustomRequestMethod = keyof SpwCustomRequestMap

export interface SpwCustomRequestClient {
  request<K extends SpwCustomRequestMethod>(
    method: K,
    params: SpwCustomRequestMap[K]['params'],
  ): Promise<SpwCustomRequestMap[K]['result']>
  annotations(): Promise<SpwAnnotationRecord[]>
  onIndexUpdated?(listener: (event: SpwIndexUpdatedNotification) => void): { dispose(): void }
  contextAtPosition(uri: string, position: SpwPosition): Promise<SpwContextAtPositionResult | null>
  workspaceManifest(): Promise<SpwWorkspaceManifest>
  workspaceTemperature(): Promise<SpwWorkspaceTemperature>
  cacheReflection(): Promise<SpwCacheReflection | null>
  referenceGraph(): Promise<SpwReferenceGraph | null>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

const CACHE_PLANES: readonly SpwCacheLayerCard['plane'][] = ['editor_probe_cache', 'lsp_session_reflection', 'runtime_cache', 'corpus_memo']

function isCacheLayerCard(value: unknown): value is SpwCacheLayerCard {
  return isRecord(value)
    && (CACHE_PLANES as readonly unknown[]).includes(value.plane)
    && typeof value.present === 'boolean'
    && typeof value.source === 'string'
}

function isAnnotationKind(value: unknown): value is SpwAnnotationKind {
  return (SPW_ANNOTATION_KINDS as readonly unknown[]).includes(value)
}

/** A well-formed record whose kind may be one this client does not know yet. */
function isAnnotationShape(value: unknown): value is Omit<SpwAnnotationRecord, 'kind'> & { kind: string } {
  if (!isRecord(value)) return false
  return typeof value.uri === 'string'
    && typeof value.line === 'number'
    && typeof value.kind === 'string'
    && typeof value.name === 'string'
    && (typeof value.body === 'undefined' || typeof value.body === 'string')
    && (typeof value.sectionLabel === 'undefined' || typeof value.sectionLabel === 'string')
    && Array.isArray(value.framePath)
    && value.framePath.every((segment) => typeof segment === 'string')
}

/**
 * A malformed entry still fails the whole payload. An entry of an unknown kind
 * is skipped: a newer server that indexes a new kind should cost this client
 * that kind, not every annotation in the Concepts tree.
 */
function parseAnnotationRecords(value: unknown): SpwAnnotationRecord[] {
  if (!Array.isArray(value)) {
    throw new Error('spw/annotations returned a non-array payload')
  }

  const records: SpwAnnotationRecord[] = []
  for (const entry of value) {
    if (!isAnnotationShape(entry)) {
      throw new Error('spw/annotations returned an invalid annotation entry')
    }
    const { kind } = entry
    if (!isAnnotationKind(kind)) continue
    records.push({ ...entry, kind })
  }

  return records
}

function isWorkspaceTemperatureEntry(value: unknown): value is SpwWorkspaceTemperatureEntry {
  if (!isRecord(value)) return false
  return typeof value.uri === 'string'
    && typeof value.tier === 'string'
    && typeof value.accessAgeRequests === 'number'
    && typeof value.writeCount === 'number'
}

function parseWorkspaceTemperature(value: unknown): SpwWorkspaceTemperature {
  if (!isRecord(value) || !Array.isArray(value.entries)) {
    throw new Error('spw/workspaceTemperature expected { entries, dualReadSpw }')
  }
  const entries: SpwWorkspaceTemperatureEntry[] = []
  for (const entry of value.entries) {
    if (!isWorkspaceTemperatureEntry(entry)) {
      throw new Error('spw/workspaceTemperature returned an invalid entry')
    }
    entries.push(entry)
  }
  if (typeof value.dualReadSpw !== 'string') {
    throw new Error('spw/workspaceTemperature missing dualReadSpw')
  }
  return { entries, dualReadSpw: value.dualReadSpw }
}

export interface SpwRequestTransport {
  sendRequest<R>(method: string, params: unknown): Promise<R>
  onNotification?<P>(method: string, handler: (params: P) => void): { dispose(): void }
}

class SpwLanguageServerRequests implements SpwCustomRequestClient {
  constructor(private readonly client: SpwRequestTransport) {}

  async request<K extends SpwCustomRequestMethod>(
    method: K,
    params: SpwCustomRequestMap[K]['params'],
  ): Promise<SpwCustomRequestMap[K]['result']> {
    return this.client.sendRequest<SpwCustomRequestMap[K]['result']>(method, params)
  }

  async annotations(): Promise<SpwAnnotationRecord[]> {
    const payload = await this.request('spw/annotations', {})
    return parseAnnotationRecords(payload)
  }

  onIndexUpdated(listener: (event: SpwIndexUpdatedNotification) => void): { dispose(): void } {
    if (!this.client.onNotification) return { dispose: () => {} }
    return this.client.onNotification<unknown>(SPW_INDEX_UPDATED_NOTIFICATION, (raw) => {
      if (isRecord(raw) && typeof raw.revision === 'number') {
        listener({
          revision: raw.revision,
          ...(typeof raw.reason === 'string' ? { reason: raw.reason } : {}),
        })
      } else {
        listener({ revision: 0 })
      }
    })
  }

  async contextAtPosition(uri: string, position: SpwPosition): Promise<SpwContextAtPositionResult | null> {
    return this.request('spw/contextAtPosition', { uri, position })
  }

  async workspaceManifest(): Promise<SpwWorkspaceManifest> {
    const payload = await this.request(SPW_WORKSPACE_MANIFEST_METHOD_V1, {})
    return parseSpwWorkspaceManifestV1(payload)
  }

  async workspaceTemperature(): Promise<SpwWorkspaceTemperature> {
    const payload = await this.request('spw/workspaceTemperature', {})
    return parseWorkspaceTemperature(payload)
  }

  async cacheReflection(): Promise<SpwCacheReflection | null> {
    const payload = await this.request('spw/cacheReflection', {})
    if (!isRecord(payload) || typeof payload.tracked !== 'number') return null
    return {
      // The cache card reads plane and layers; dropping them showed the LSP plane as absent.
      ...(payload.plane === 'lsp_session_reflection' ? { plane: payload.plane } : {}),
      ...(Array.isArray(payload.layers) ? { layers: payload.layers.filter(isCacheLayerCard) } : {}),
      beat: typeof payload.beat === 'number' ? payload.beat : 0,
      tracked: payload.tracked,
      concentration: typeof payload.concentration === 'number' ? payload.concentration : 0,
      notes: Array.isArray(payload.notes) ? (payload.notes as SpwAttentionNote[]) : [],
      families: Array.isArray(payload.families) ? (payload.families as SpwSignatureFamily[]) : [],
    }
  }

  async referenceGraph(): Promise<SpwReferenceGraph | null> {
    const payload = await this.request('spw/referenceGraph', {})
    if (!isRecord(payload) || typeof payload.surfaces !== 'number') return null
    if (typeof payload.dualReadSpw !== 'string') return null
    return {
      surfaces: payload.surfaces,
      edges: typeof payload.edges === 'number' ? payload.edges : 0,
      hubs: Array.isArray(payload.hubs) ? (payload.hubs as SpwReferenceGraphEntry[]) : [],
      orphans: Array.isArray(payload.orphans) ? (payload.orphans as string[]) : [],
      external: typeof payload.external === 'number' ? payload.external : 0,
      unresolved: typeof payload.unresolved === 'number' ? payload.unresolved : 0,
      dualReadSpw: payload.dualReadSpw,
    }
  }
}

export function createSpwCustomRequestClient(client: SpwRequestTransport): SpwCustomRequestClient {
  return new SpwLanguageServerRequests(client)
}
