/**
 * Server Index — workspace intelligence backbone
 *
 * Owns the annotation index, parse cache, concept clusters,
 * and projection graph for the LSP server. All editor-facing
 * providers (hover, diagnostics, symbols, completion, code lens)
 * read from this index rather than re-parsing on every request.
 *
 * Cache tiers follow .spw/biome/ocean/algos/cache.spw:
 *   hot  (8 beats)  — open files: parsed AST + selector hits + annotations
 *   warm (64 beats) — recent files: annotation index, resolved paths
 *   cold (256 beats) — workspace: full scan results, projection graph
 */

import { promises as fs } from 'node:fs'
import path from 'node:path'
import {
  FileFactsStore,
  parse,
  canonicalize,
  hashString,
  particleMix,
  significantTokens,
  type FileFactsIR,
  type ParseOutput,
  type ParticleMix,
  type Token,
} from '@spwashi/spw-seed'
import { selectPathRefs, type SpwSelectorHit } from './spw-selector'
import { BRAID_PREFIX, annotationFromApposition, normalizeReading } from './apposition'

// ── Types ───────────────────────────────────────────────────────

/**
 * `lens` is the `#:` particle (the seed calls it case); `apposition` is a named
 * `~#name(reading)` — a reading laid beside a form. They share a word only by
 * accident, so they stay distinct kinds.
 */
export type AnnotationKind = 'topic' | 'lens' | 'intent' | 'anchor' | 'prompt_root' | 'apposition'

export interface AnnotationEntry {
  file: string
  line: number       // 0-indexed
  kind: AnnotationKind
  name: string
  /** The reading an `apposition` carries — its paren body, trimmed. */
  body?: string
  sectionLabel?: string
  framePath: string[]
}

export interface DocumentLineContext {
  framePath: string[]
  ambientBraids: string[]
  localBraids: string[]
  enteredFrame: string | null
  deltaBraids: string[]
}

export interface DocumentState {
  uri: string
  filePath: string
  text: string
  version: number
  contentHash: string
  parseResult: ParseOutput | null
  /** Immutable, content-hashed syntax facts (strictly separate from mutable session/view state). */
  fileFacts: FileFactsIR | null
  selectorHits: SpwSelectorHit[]
  annotations: AnnotationEntry[]
  frames: FrameEntry[]
  lineContexts: DocumentLineContext[]
  /** Particle signature of the surface — the material behind its cache stance. */
  mix: ParticleMix
  /**
   * Times this surface was opened. Counted from didOpen rather than from
   * handler traffic, so it measures navigation — returning to a surface —
   * and not how chatty the editor was about it.
   */
  visits: number
  /** Beat of the last edit, so a write that was never revisited is visible. */
  lastWriteEpoch: number
  lastAccessEpoch: number
  open?: boolean
  pinned?: boolean
  tier: 'hot' | 'warm' | 'cold'
  writeCount: number
}

export interface ProjectionEntry {
  name: string
  root: string
  source: string
  specOwner: string
  generatorOwner: string
  status: string
}

export interface FrameEntry {
  file: string
  line: number       // 0-indexed
  name: string
  framePath: string[]  // full path including this frame
}

export interface ConceptCluster {
  name: string
  entries: AnnotationEntry[]
  coOccurs: Map<string, number>
}

export interface SelectorDefinition {
  name: string
  include: string[]
  combine: string
  grounding: string
  file: string
}

// ── Constants ───────────────────────────────────────────────────

const WARM_TTL = 64
const COLD_TTL = 256
const DEFAULT_FORMAT_OPTIONS = {
  normalizeNewlines: true,
  trimTrailingWhitespace: true,
  ensureFinalNewline: true,
  collapseBlankLines: false,
  indentBraces: true,
  indentSize: 2,
  alignComments: true,
  commentColumn: 40,
  blankLineBetweenFrames: true,
} as const


/** Directories the workspace index never holds: VCS, builds, worktree copies, and scratch. */
const IGNORED_DIRS = new Set(['.git', 'node_modules', 'dist', 'release', '.claude', '_workbench', '.tmp'])

// ── Sigil semantics ─────────────────────────────────────────────

export interface SigilSemantic {
  role: string
  physics: string
  phase: string
  phaseIndex: number
  tuning: string
}

// Validated against OperatorKind from @spwashi/spw-seed — satisfies ensures full coverage.
// Declared as Record<string, ...> so runtime string-key lookups stay type-safe.
export const SIGIL_SEMANTICS: Record<string, SigilSemantic> = {
  '!': { role: 'action / injection', physics: 'kinetic — fires effect on world', phase: 'phase 0', phaseIndex: 0, tuning: 'gate effects behind deterministic spell macros' },
  '?': { role: 'wonder / probe', physics: 'measurement — is there something?', phase: 'phase 1', phaseIndex: 1, tuning: 'increase sampling density around high-drift zones' },
  '~': { role: 'potential / superposition', physics: 'wavefunction — defer, name', phase: 'phase 2', phaseIndex: 2, tuning: 'delay collapse until ambiguity drops below threshold' },
  '@': { role: 'perspective / observer', physics: 'observation — push scope', phase: 'phase 3', phaseIndex: 3, tuning: 'cache scope-local reads aggressively (hot tier)' },
  '&': { role: 'confluence / merge', physics: 'entanglement — combine frames', phase: 'phase 4', phaseIndex: 4, tuning: 'cluster before merge to reduce coupling pressure' },
  '*': { role: 'value / collapse', physics: 'collapse — scope to concrete', phase: 'phase 5', phaseIndex: 5, tuning: 'materialize selected projections only' },
  '^': { role: 'integration / framing', physics: 'emission — bind upward', phase: 'phase 6', phaseIndex: 6, tuning: 'commit invariant summaries; avoid full replay' },
  '=': { role: 'config / constraint', physics: 'bias — forcing state', phase: 'binding', phaseIndex: -1, tuning: 'stabilize noisy branches with explicit bounds' },
  '%': { role: 'measure / observation', physics: 'scalar — quantify relevance', phase: 'observe', phaseIndex: -1, tuning: 'promote repeated measures into cached aggregates' },
  '#': { role: 'annotation / resonance', physics: 'vibration — self-reference, meta', phase: 'meta', phaseIndex: -1, tuning: 'use anchors/lenses to reduce lookup entropy' },
  '.': { role: 'ground / access', physics: 'ground state — context, separator', phase: 'access', phaseIndex: -1, tuning: 'ground refs early for replayability' },
  '$': { role: 'selector / addressing', physics: 'addressing potential', phase: 'query', phaseIndex: -1, tuning: 'normalize selector forms to improve cache hit rate' },
  '<>': { role: 'capsule / shell', physics: 'enclosure — wrap and transport', phase: 'access', phaseIndex: -1, tuning: 'use for short-lived transport envelopes' },
  '_': { role: 'intrinsic / identity', physics: 'identity — core register', phase: 'identity', phaseIndex: -1, tuning: 'carry stable label identity across transforms' },
} satisfies Record<string, SigilSemantic>

const SPIRIT_SEQUENCE = '?~ <#.> @(#.) &[#.] *{#.} ^'
const SPIRIT_PHASES = ['?~', '<#.>', '@(#.)', '&[#.]', '*{#.}', '^']

export function escapeMarkdownInline(value: string): string {
  return value.replace(/[\\`*_{}\[\]()#+\-.!|]/g, '\\$&')
}

// ── ServerIndex ─────────────────────────────────────────────────

export class ServerIndex {
  private documents = new Map<string, DocumentState>()
  private workspaceAnnotations: AnnotationEntry[] = []
  /** Particle and datum entries by name. Appositions are kept out: see `appositionsByName`. */
  private annotationsByName = new Map<string, AnnotationEntry[]>()
  /**
   * `~#name(reading)` entries by name, apart from the particles: `~#lens(…)`
   * and `#:lens` share a word, not a concept, so no lookup through the
   * particle map counts a reading as one more `#lens`. Handlers that find the
   * name in source with their own regex never consult this split.
   */
  private appositionsByName = new Map<string, AnnotationEntry[]>()
  private annotationsByFile = new Map<string, AnnotationEntry[]>()
  private workspaceFrames: FrameEntry[] = []
  private framesByName = new Map<string, FrameEntry[]>()
  private framesByFile = new Map<string, FrameEntry[]>()
  private projections: ProjectionEntry[] = []
  private selectorDefs = new Map<string, SelectorDefinition>()
  /**
   * Citations per workspace file, keyed by content hash. Citations come from a
   * parse, and the scan already parses every file, so a corpus pass — the
   * reference graph, cross-file references — reads them here instead of
   * parsing the workspace a second time.
   */
  private citationsByFile = new Map<string, { hash: string; hits: SpwSelectorHit[] }>()
  private fileFactsStore = new FileFactsStore()
  private requestEpoch = 0
  private workspaceRoot: string

  // ── Workspace config (loaded from .spw/shelves.spw, topology.spw, editing.spw) ──
  private shelfRoots = new Map<string, string>()             // name → absolute path
  private topologySubroots = new Map<string, {               // name → topology entry
    resolvedPath: string
    cachePrefix: string
  }>()
  private editingCategories = new Map<string, string[]>()    // category → shelf key array

  constructor(workspaceRoot: string) {
    this.workspaceRoot = workspaceRoot
  }

  // ── Beat tracking ───────────────────────────────────────────

  tick(): void {
    this.requestEpoch += 1
    if (this.requestEpoch % WARM_TTL === 0) {
      this.evictStale()
    }
  }

  private evictStale(): void {
    for (const [uri, doc] of this.documents) {
      if (doc.tier === 'hot') continue // open docs stay hot
      const age = this.requestEpoch - doc.lastAccessEpoch
      if (doc.tier === 'warm' && age > WARM_TTL) {
        doc.tier = 'cold'
      } else if (doc.tier === 'cold' && age > COLD_TTL) {
        this.documents.delete(uri)
      }
    }
  }

  evictDocument(uri: string): boolean {
    if (this.documents.get(uri)?.open) return false
    return this.documents.delete(uri)
  }

  pinHotDocument(uri: string): boolean {
    const doc = this.documents.get(uri)
    if (!doc) return false
    doc.pinned = true
    doc.tier = 'hot'
    doc.lastAccessEpoch = this.requestEpoch
    return true
  }

  // ── Request-activity probe (not substrate pulse / temperature) ─

  /**
   * Public activity evidence: request epoch and per-document access ages.
   * Retention tier stays internal (eviction only) — not projected as temperature.
   */
  getActivityStatus(uri?: string) {
    let surface:
      | {
          uri: string
          visits: number
          lastWriteEpoch: number
          lastAccessEpoch: number
          accessAgeRequests: number
        }
      | undefined

    if (uri) {
      const doc = this.documents.get(uri)
      if (doc) {
        surface = {
          uri: doc.uri,
          visits: doc.visits,
          lastWriteEpoch: doc.lastWriteEpoch,
          lastAccessEpoch: doc.lastAccessEpoch,
          accessAgeRequests: this.requestEpoch - doc.lastAccessEpoch,
        }
      }
    }

    return {
      requestEpoch: this.requestEpoch,
      activeDocuments: this.documents.size,
      surface,
    }
  }

  // ── Document lifecycle ────────────────────────────────────────

  openDocument(uri: string, filePath: string, text: string, version: number): DocumentState {
    const doc = this.ensureDocument(uri, filePath, text, version)
    doc.open = true
    doc.tier = 'hot'
    doc.visits += 1
    return doc
  }

  updateDocument(uri: string, text: string, version: number): DocumentState | null {
    const doc = this.documents.get(uri)
    if (!doc) return null

    const newHash = hashString(text)
    if (newHash === doc.contentHash) {
      doc.version = version
      doc.lastAccessEpoch = this.requestEpoch
      return doc
    }

    doc.text = text
    doc.version = version
    doc.contentHash = newHash
    doc.lastAccessEpoch = this.requestEpoch
    doc.lastWriteEpoch = this.requestEpoch
    doc.writeCount++

    // Reparse and invalidate any dependent alias resolutions targeting this file.
    this.fileFactsStore.invalidateReferrer(doc.filePath)
    this.fileFactsStore.invalidateTarget(doc.filePath)
    this.parseDocument(doc)
    return doc
  }

  closeDocument(uri: string): void {
    const doc = this.documents.get(uri)
    if (!doc) return
    doc.open = false
    doc.tier = doc.pinned ? 'hot' : 'warm'
    doc.lastAccessEpoch = this.requestEpoch
  }

  saveDocument(uri: string): void {
    const doc = this.documents.get(uri)
    if (!doc) return

    // A file the workspace walk skips stays out of the workspace index, even when saved.
    if (!this.inIndexScope(doc.filePath)) {
      this.forgetFile(doc.filePath)
      return
    }

    // Invalidate dependent alias resolutions pointing at this saved file even if referrers are byte-identical.
    this.fileFactsStore.invalidateTarget(doc.filePath)

    // Reindex annotations and frames for this file in the workspace index
    this.removeAnnotationsForFile(doc.filePath)
    for (const entry of doc.annotations) {
      this.addAnnotation(entry)
    }
    this.removeFramesForFile(doc.filePath)
    for (const entry of doc.frames) {
      this.addFrame(entry)
    }
  }

  allDocuments(): Map<string, DocumentState> {
    return this.documents
  }

  /** Immutable content-hashed syntax facts for an open/indexed document (strictly separate from view state). */
  getFileFacts(uri: string): FileFactsIR | null {
    return this.documents.get(uri)?.fileFacts ?? null
  }

  /** Shared content-addressed FileFactsStore with target-keyed dependent alias invalidation. */
  getFileFactsStore(): FileFactsStore {
    return this.fileFactsStore
  }

  getCurrentRequestEpoch(): number {
    return this.requestEpoch
  }

  /** @deprecated Prefer getCurrentRequestEpoch */
  getCurrentBeat(): number {
    return this.requestEpoch
  }

  getDocument(uri: string): DocumentState | null {
    const doc = this.documents.get(uri)
    if (doc) {
      doc.lastAccessEpoch = this.requestEpoch
    }
    return doc ?? null
  }

  async getDocumentText(uri: string, filePath: string | null): Promise<string | null> {
    const doc = this.documents.get(uri)
    if (doc) return doc.text
    if (!filePath) return null
    try {
      return await fs.readFile(filePath, 'utf8')
    } catch {
      return null
    }
  }

  private ensureDocument(uri: string, filePath: string, text: string, version: number): DocumentState {
    const existing = this.documents.get(uri)
    if (existing) {
      const newHash = hashString(text)
      if (newHash !== existing.contentHash) {
        existing.text = text
        existing.contentHash = newHash
        this.parseDocument(existing)
      }
      existing.version = version
      existing.lastAccessEpoch = this.requestEpoch
      return existing
    }

    const doc: DocumentState = {
      uri,
      filePath,
      text,
      version,
      contentHash: hashString(text),
      parseResult: null,
      fileFacts: null,
      selectorHits: [],
      annotations: [],
      frames: [],
      lineContexts: [],
      mix: { deixis: 0, case: 0, mood: 0, aspect: 0 },
      visits: 0,
      lastWriteEpoch: -1,
      lastAccessEpoch: this.requestEpoch,
      tier: 'warm',
      writeCount: 0,
    }
    this.documents.set(uri, doc)
    this.parseDocument(doc)
    return doc
  }

  private parseDocument(doc: DocumentState): void {
    try {
      doc.parseResult = parse(doc.text, { eventPolicy: 'diagnostics', path: doc.filePath })
    } catch {
      doc.parseResult = null
    }
    doc.fileFacts = this.fileFactsStore.getOrExtract(doc.text, { parseResult: doc.parseResult }).facts
    // Citations read the parse just made; a parse that threw falls back to text.
    doc.selectorHits = selectPathRefs(doc.text, doc.parseResult)
    doc.mix = particleMix(doc.parseResult?.ast ?? null, doc.text)
    // Pass parse result so analyzeDocumentContext reuses tokens already produced
    const structure = analyzeDocumentContext(doc.filePath, doc.text, doc.parseResult)
    doc.annotations = structure.annotations
    doc.frames = structure.frames
    doc.lineContexts = structure.lineContexts
  }

  // ── Workspace config loading ──────────────────────────────────

  /** Parse @name: ~"./path" entries from .spw/shelves.spw using token stream */
  private async loadShelves(): Promise<void> {
    const shelvesPath = path.join(this.workspaceRoot, '.spw', 'shelves.spw')
    try {
      const text = await fs.readFile(shelvesPath, 'utf8')
      const shelvesDir = path.dirname(shelvesPath)
      const { tokens } = parse(text, { eventPolicy: 'none', path: shelvesPath })
      const sig = significantTokens(tokens)

      for (let i = 0; i < sig.length; i++) {
        const tok = sig[i]
        // @name : ~"./path"
        if (tok.type !== 'OPERATOR' || tok.kind !== '@') continue
        const name = sig[i + 1]
        const colon = sig[i + 2]
        const tilde = sig[i + 3]
        const pathTok = sig[i + 4]
        if (
          name?.type === 'IDENTIFIER' &&
          colon?.type === 'COLON' &&
          tilde?.type === 'OPERATOR' && tilde.kind === '~' &&
          pathTok?.type === 'STRING'
        ) {
          const rel = pathTok.value.replace(/^["'`]|["'`]$/g, '')
          this.shelfRoots.set(name.value, path.resolve(shelvesDir, rel))
          i += 4
        }
      }
    } catch {
      // shelves.spw not found — fall back to defaults later
    }
  }

  /** Parse ^subroot[name]{ ... } from topology.spw using token stream */
  private async loadTopology(): Promise<void> {
    const topologyPath = path.join(this.workspaceRoot, '.spw', 'topology.spw')
    try {
      const text = await fs.readFile(topologyPath, 'utf8')
      const { tokens } = parse(text, { eventPolicy: 'none', path: topologyPath })
      const sig = significantTokens(tokens)

      for (let i = 0; i < sig.length; i++) {
        // ^subroot[name]{
        const tok = sig[i]
        if (tok.type !== 'OPERATOR' || tok.kind !== '^') continue
        const label = sig[i + 1]
        if (label?.type !== 'IDENTIFIER' || label.value !== 'subroot') continue
        const open = sig[i + 2]
        const nameTok = sig[i + 3]
        const close = sig[i + 4]
        const brace = sig[i + 5]
        if (
          open?.type === 'CONTAINER_OPEN' && open.kind === '[' &&
          nameTok?.type === 'IDENTIFIER' &&
          close?.type === 'CONTAINER_CLOSE' && close.kind === ']' &&
          brace?.type === 'CONTAINER_OPEN' && brace.kind === '{'
        ) {
          const name = nameTok.value
          i += 5
          // Scan body until matching }
          let depth = 1
          const bodyTokens: Token[] = []
          while (++i < sig.length && depth > 0) {
            const bt = sig[i]
            if (bt.type === 'CONTAINER_OPEN' && bt.kind === '{') depth++
            else if (bt.type === 'CONTAINER_CLOSE' && bt.kind === '}') { depth--; if (depth === 0) break }
            bodyTokens.push(bt)
          }
          // Extract path: @shelf and cache_key_prefix: key from bodyTokens
          let shelfName = name
          let cachePrefix = name
          for (let j = 0; j < bodyTokens.length; j++) {
            const key = bodyTokens[j]
            if (key?.type !== 'IDENTIFIER') continue
            const colon = bodyTokens[j + 1]
            if (colon?.type !== 'COLON') continue
            const val = bodyTokens[j + 2]
            if (key.value === 'path' && val?.type === 'OPERATOR' && val.kind === '@') {
              const rootName = bodyTokens[j + 3]
              if (rootName?.type === 'IDENTIFIER') shelfName = rootName.value
            } else if (key.value === 'cache_key_prefix' && val?.type === 'IDENTIFIER') {
              cachePrefix = val.value
            }
          }
          const resolvedPath = this.shelfRoots.get(shelfName) ??
            path.join(this.workspaceRoot, '.spw', name)
          this.topologySubroots.set(name, { resolvedPath, cachePrefix })
        }
      }
    } catch {
      // topology.spw not found
    }
  }

  /** Parse ^category[name]{ subroots: [...] } from editing.spw using token stream */
  private async loadEditing(): Promise<void> {
    const editingPath = path.join(this.workspaceRoot, '.spw', 'editing.spw')
    try {
      const text = await fs.readFile(editingPath, 'utf8')
      const { tokens } = parse(text, { eventPolicy: 'none', path: editingPath })
      const sig = significantTokens(tokens)

      for (let i = 0; i < sig.length; i++) {
        // ^category[name]{
        const tok = sig[i]
        if (tok.type !== 'OPERATOR' || tok.kind !== '^') continue
        const label = sig[i + 1]
        if (label?.type !== 'IDENTIFIER' || label.value !== 'category') continue
        const open = sig[i + 2]
        const nameTok = sig[i + 3]
        const close = sig[i + 4]
        const brace = sig[i + 5]
        if (
          open?.type === 'CONTAINER_OPEN' && open.kind === '[' &&
          nameTok?.type === 'IDENTIFIER' &&
          close?.type === 'CONTAINER_CLOSE' && close.kind === ']' &&
          brace?.type === 'CONTAINER_OPEN' && brace.kind === '{'
        ) {
          const name = nameTok.value
          i += 5
          let depth = 1
          const bodyTokens: Token[] = []
          while (++i < sig.length && depth > 0) {
            const bt = sig[i]
            if (bt.type === 'CONTAINER_OPEN' && bt.kind === '{') depth++
            else if (bt.type === 'CONTAINER_CLOSE' && bt.kind === '}') { depth--; if (depth === 0) break }
            bodyTokens.push(bt)
          }
          // Find subroots: [ @root/sub, ... ]
          const keys: string[] = []
          for (let j = 0; j < bodyTokens.length; j++) {
            const bt = bodyTokens[j]
            if (bt?.type === 'OPERATOR' && bt.kind === '@') {
              // Collect @root/path/sub segments: @IDENT (/ IDENT)*
              let key = bodyTokens[j + 1]?.value ?? ''
              let k = j + 2
              while (
                bodyTokens[k]?.type === 'CONNECTOR' && bodyTokens[k]?.kind === '/' &&
                bodyTokens[k + 1]?.type === 'IDENTIFIER'
              ) {
                key += '/' + bodyTokens[k + 1].value
                k += 2
              }
              if (key) keys.push(key)
            }
          }
          this.editingCategories.set(name, keys)
        }
      }
    } catch {
      // editing.spw not found
    }
  }

  // ── Workspace scanning ────────────────────────────────────────

  private scanning: Promise<void> | null = null

  /**
   * Settles once the scan in progress, if any, has finished. A workspace-wide
   * reader waits on it so it reuses the scan's parses instead of racing it.
   */
  scanSettled(): Promise<void> {
    return this.scanning ?? Promise.resolve()
  }

  scanWorkspace(): Promise<void> {
    const run = this.scan()
    this.scanning = run.catch(() => {})
    return run
  }

  private async scan(): Promise<void> {
    this.workspaceAnnotations = []
    this.annotationsByName.clear()
    this.appositionsByName.clear()
    this.annotationsByFile.clear()
    this.workspaceFrames = []
    this.framesByName.clear()
    this.framesByFile.clear()
    this.projections = []
    this.selectorDefs.clear()
    this.citationsByFile.clear()

    // Load workspace config files first (shelves → topology depends on shelf roots)
    await this.loadShelves()
    await this.loadTopology()
    await this.loadEditing()

    const spwFiles = await this.collectSpwFiles(this.workspaceRoot)

    for (const filePath of spwFiles) {
      try {
        const text = await fs.readFile(filePath, 'utf8')
        const parsed = parse(text, { eventPolicy: 'none', path: filePath })
        const structure = analyzeDocumentContext(filePath, text, parsed)
        for (const entry of structure.annotations) {
          this.addAnnotation(entry)
        }
        for (const entry of structure.frames) {
          this.addFrame(entry)
        }
        this.rememberCitations(filePath, text, parsed)

        // Extract selector definitions from sel.spw-like files
        this.extractSelectorDefs(filePath, text)
      } catch {
        // skip unreadable files
      }
    }

    // Parse projection graph from gen/index.spw
    await this.parseProjectionGraph()
  }

  private async collectSpwFiles(dir: string): Promise<string[]> {
    const out: string[] = []
    try {
      const entries = await fs.readdir(dir, { withFileTypes: true })
      for (const entry of entries) {
        if (entry.isDirectory() && IGNORED_DIRS.has(entry.name)) continue
        const target = path.join(dir, entry.name)
        if (entry.isDirectory()) {
          out.push(...await this.collectSpwFiles(target))
        } else if (entry.isFile() && entry.name.endsWith('.spw')) {
          out.push(target)
        }
      }
    } catch {
      // directory unreadable
    }
    return out
  }

  // ── Annotation extraction ─────────────────────────────────────

  private nameMapFor(entry: AnnotationEntry): Map<string, AnnotationEntry[]> {
    return entry.kind === 'apposition' ? this.appositionsByName : this.annotationsByName
  }

  private addAnnotation(entry: AnnotationEntry): void {
    this.workspaceAnnotations.push(entry)

    const names = this.nameMapFor(entry)
    const byName = names.get(entry.name)
    if (byName) {
      byName.push(entry)
    } else {
      names.set(entry.name, [entry])
    }

    const byFile = this.annotationsByFile.get(entry.file)
    if (byFile) {
      byFile.push(entry)
    } else {
      this.annotationsByFile.set(entry.file, [entry])
    }
  }

  /**
   * Whether a file belongs in the workspace index: no directory between the
   * workspace root and the file is one the walk skips. A file outside the root
   * keeps the old behaviour and is indexed when opened.
   */
  inIndexScope(filePath: string): boolean {
    const rel = path.relative(this.workspaceRoot, filePath)
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return true
    return !rel.split(path.sep).slice(0, -1).some((segment) => IGNORED_DIRS.has(segment))
  }

  /** Drop one file's annotations, frames, citations, and selector definitions. */
  private forgetFile(filePath: string): void {
    this.removeAnnotationsForFile(filePath)
    this.removeFramesForFile(filePath)
    this.citationsByFile.delete(filePath)
    for (const [name, def] of this.selectorDefs) {
      if (def.file === filePath) this.selectorDefs.delete(name)
    }
  }

  /** Drop every indexed file under a directory that was deleted; returns how many. */
  forgetFilesUnder(dirPath: string): number {
    const prefix = dirPath.endsWith(path.sep) ? dirPath : dirPath + path.sep
    const files = new Set([...this.annotationsByFile.keys(), ...this.framesByFile.keys(), ...this.citationsByFile.keys()])
    let count = 0
    for (const file of files) {
      if (!file.startsWith(prefix)) continue
      this.forgetFile(file)
      count += 1
    }
    return count
  }

  /** Re-read a file from disk and refresh its annotation and frame index entries. */
  async refreshFileAnnotations(filePath: string): Promise<void> {
    this.fileFactsStore.invalidateReferrer(filePath)
    this.fileFactsStore.invalidateTarget(filePath)
    if (!this.inIndexScope(filePath)) {
      this.forgetFile(filePath)
      return
    }
    try {
      const text = await fs.readFile(filePath, 'utf8')
      this.removeAnnotationsForFile(filePath)
      this.removeFramesForFile(filePath)
      const parsed = parse(text, { eventPolicy: 'none', path: filePath })
      const structure = analyzeDocumentContext(filePath, text, parsed)
      for (const entry of structure.annotations) {
        this.addAnnotation(entry)
      }
      for (const entry of structure.frames) {
        this.addFrame(entry)
      }
      this.rememberCitations(filePath, text, parsed)
      this.extractSelectorDefs(filePath, text)
    } catch {
      // file deleted or unreadable — clear its entries
      this.removeAnnotationsForFile(filePath)
      this.removeFramesForFile(filePath)
      this.citationsByFile.delete(filePath)
    }
  }

  private rememberCitations(filePath: string, text: string, parsed?: ParseOutput | null): SpwSelectorHit[] {
    const hits = selectPathRefs(text, parsed)
    this.citationsByFile.set(filePath, { hash: hashString(text), hits })
    return hits
  }

  /** Citations in a workspace file's text, parsed at most once per content. */
  citationsFor(filePath: string, text: string): SpwSelectorHit[] {
    const known = this.citationsByFile.get(filePath)
    if (known && known.hash === hashString(text)) return known.hits
    return this.rememberCitations(filePath, text)
  }

  private removeAnnotationsForFile(filePath: string): void {
    const old = this.annotationsByFile.get(filePath) || []
    for (const entry of old) {
      const names = this.nameMapFor(entry)
      const arr = names.get(entry.name)
      if (arr) {
        const idx = arr.indexOf(entry)
        if (idx >= 0) arr.splice(idx, 1)
        if (arr.length === 0) names.delete(entry.name)
      }
    }
    this.workspaceAnnotations = this.workspaceAnnotations.filter(e => e.file !== filePath)
    this.annotationsByFile.delete(filePath)
  }

  private addFrame(entry: FrameEntry): void {
    this.workspaceFrames.push(entry)
    const byName = this.framesByName.get(entry.name)
    if (byName) { byName.push(entry) } else { this.framesByName.set(entry.name, [entry]) }
    const byFile = this.framesByFile.get(entry.file)
    if (byFile) { byFile.push(entry) } else { this.framesByFile.set(entry.file, [entry]) }
  }

  private removeFramesForFile(filePath: string): void {
    const old = this.framesByFile.get(filePath) || []
    for (const entry of old) {
      const arr = this.framesByName.get(entry.name)
      if (arr) {
        const idx = arr.indexOf(entry)
        if (idx >= 0) arr.splice(idx, 1)
        if (arr.length === 0) this.framesByName.delete(entry.name)
      }
    }
    this.workspaceFrames = this.workspaceFrames.filter(e => e.file !== filePath)
    this.framesByFile.delete(filePath)
  }

  // ── Annotation queries ────────────────────────────────────────

  /** Particle and datum entries named `name`; appositions are read through `lookupAppositions`. */
  lookupAnnotation(name: string): AnnotationEntry[] {
    return this.annotationsByName.get(name) || []
  }

  /** Every `~#name(…)` apposition, whatever its reading. */
  lookupAppositions(name: string): AnnotationEntry[] {
    return this.appositionsByName.get(name) || []
  }

  /**
   * Particles and data match on their name, appositions on their reading only:
   * every `~#lens(…)` is named `lens`, and matching that name would bury the
   * `#:lens` entries under a caller's cap. Ranked so a cap cuts readings
   * first: exact names, then partial names, then readings, each in index order.
   */
  searchAnnotations(query: string): AnnotationEntry[] {
    const q = query.toLowerCase()
    const exact: AnnotationEntry[] = []
    const partial: AnnotationEntry[] = []
    const readings: AnnotationEntry[] = []
    for (const e of this.workspaceAnnotations) {
      if (e.kind === 'apposition') {
        if (e.body?.toLowerCase().includes(q)) readings.push(e)
        continue
      }
      const name = e.name.toLowerCase()
      if (name === q) exact.push(e)
      else if (name.includes(q)) partial.push(e)
    }
    return [...exact, ...partial, ...readings]
  }

  /**
   * Every `~#name(…)` apposition that states the same reading. Readings are
   * compared through `normalizeReading`, so `living_system` and `Living System`
   * count as one recurring lens rather than two one-offs.
   */
  lookupReading(name: string, body: string): AnnotationEntry[] {
    const key = normalizeReading(body)
    return this.lookupAppositions(name).filter(e => e.body !== undefined && normalizeReading(e.body) === key)
  }

  annotationsForFile(filePath: string): AnnotationEntry[] {
    return this.annotationsByFile.get(filePath) || []
  }

  allAnnotationNames(): string[] {
    return [...this.annotationsByName.keys()].sort()
  }

  allAnnotations(): AnnotationEntry[] {
    return this.workspaceAnnotations
  }

  searchFrames(query: string): FrameEntry[] {
    const q = query.toLowerCase()
    return this.workspaceFrames.filter(e => e.name.toLowerCase().includes(q))
  }

  framesForFile(filePath: string): FrameEntry[] {
    return this.framesByFile.get(filePath) || []
  }

  getContextAtPosition(
    uri: string,
    position: { line: number, character: number },
  ): DocumentLineContext | null {
    const doc = this.documents.get(uri)
    if (!doc) return null
    const line = Math.max(0, Math.min(position.line, doc.lineContexts.length - 1))
    return doc.lineContexts[line] ?? null
  }

  /** Compute co-occurrence: annotations that appear in the same file. Appositions are readings, not concepts, and stay out. */
  coOccurrences(name: string): Map<string, number> {
    const entries = this.annotationsByName.get(name) || []
    const counts = new Map<string, number>()

    for (const entry of entries) {
      const siblings = this.annotationsByFile.get(entry.file) || []
      for (const sibling of siblings) {
        if (sibling.name === name || sibling.kind === 'apposition') continue
        counts.set(sibling.name, (counts.get(sibling.name) ?? 0) + 1)
      }
    }

    return counts
  }

  /** Top N co-occurring annotations sorted by frequency */
  topCoOccurrences(name: string, limit: number = 5): Array<{ name: string; count: number }> {
    const counts = this.coOccurrences(name)
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([n, count]) => ({ name: n, count }))
  }

  // ── Selector definitions ──────────────────────────────────────

  private extractSelectorDefs(filePath: string, text: string): void {
    const { tokens } = parse(text, { eventPolicy: 'none', path: filePath })
    const sig = significantTokens(tokens)

    for (let i = 0; i < sig.length; i++) {
      // ^selector[name]{
      const tok = sig[i]
      if (tok.type !== 'OPERATOR' || tok.kind !== '^') continue
      const label = sig[i + 1]
      if (label?.type !== 'IDENTIFIER' || label.value !== 'selector') continue
      const open = sig[i + 2]
      const nameTok = sig[i + 3]
      const close = sig[i + 4]
      const brace = sig[i + 5]
      if (
        open?.type === 'CONTAINER_OPEN' && open.kind === '[' &&
        nameTok?.type === 'IDENTIFIER' &&
        close?.type === 'CONTAINER_CLOSE' && close.kind === ']' &&
        brace?.type === 'CONTAINER_OPEN' && brace.kind === '{'
      ) {
        const name = nameTok.value
        i += 5
        let depth = 1
        const bodyTokens: Token[] = []
        while (++i < sig.length && depth > 0) {
          const bt = sig[i]
          if (bt.type === 'CONTAINER_OPEN' && bt.kind === '{') depth++
          else if (bt.type === 'CONTAINER_CLOSE' && bt.kind === '}') { depth--; if (depth === 0) break }
          bodyTokens.push(bt)
        }
        const include: string[] = []
        let combine = ''
        let grounding = ''
        for (let j = 0; j < bodyTokens.length; j++) {
          const key = bodyTokens[j]
          if (key?.type !== 'IDENTIFIER') continue
          const colon = bodyTokens[j + 1]
          if (colon?.type !== 'COLON') continue
          const val = bodyTokens[j + 2]
          if (!val) continue
          if (key.value === 'include' && val.type === 'CONTAINER_OPEN' && val.kind === '[') {
            let k = j + 3
            while (k < bodyTokens.length && !(bodyTokens[k]?.type === 'CONTAINER_CLOSE' && bodyTokens[k]?.kind === ']')) {
              const item = bodyTokens[k]
              if (item?.type === 'IDENTIFIER' || item?.type === 'STRING') {
                include.push(item.value.replace(/^["'`]|["'`]$/g, ''))
              }
              k++
            }
          } else if (key.value === 'combine' && (val.type === 'IDENTIFIER' || val.type === 'STRING')) {
            combine = val.value.replace(/^["'`]|["'`]$/g, '')
          } else if (key.value === 'grounding' && (val.type === 'IDENTIFIER' || val.type === 'STRING')) {
            grounding = val.value.replace(/^["'`]|["'`]$/g, '')
          }
        }
        this.selectorDefs.set(name, { name, include, combine, grounding, file: filePath })
      }
    }
  }

  getSelectorDef(name: string): SelectorDefinition | null {
    return this.selectorDefs.get(name) ?? null
  }

  // ── Projection graph ──────────────────────────────────────────

  private async parseProjectionGraph(): Promise<void> {
    const genIndexPath = path.join(this.workspaceRoot, '.spw', 'gen', 'index.spw')
    try {
      const text = await fs.readFile(genIndexPath, 'utf8')
      const { tokens } = parse(text, { eventPolicy: 'none', path: genIndexPath })
      const sig = significantTokens(tokens)

      for (let i = 0; i < sig.length; i++) {
        // ^projection[name]{
        const tok = sig[i]
        if (tok.type !== 'OPERATOR' || tok.kind !== '^') continue
        const label = sig[i + 1]
        if (label?.type !== 'IDENTIFIER' || label.value !== 'projection') continue
        const open = sig[i + 2]
        const nameTok = sig[i + 3]
        const close = sig[i + 4]
        const brace = sig[i + 5]
        if (
          open?.type === 'CONTAINER_OPEN' && open.kind === '[' &&
          (nameTok?.type === 'IDENTIFIER' || nameTok?.type === 'STRING') &&
          close?.type === 'CONTAINER_CLOSE' && close.kind === ']' &&
          brace?.type === 'CONTAINER_OPEN' && brace.kind === '{'
        ) {
          const name = nameTok.value.replace(/^["'`]|["'`]$/g, '')
          i += 5
          let depth = 1
          const bodyTokens: Token[] = []
          while (++i < sig.length && depth > 0) {
            const bt = sig[i]
            if (bt.type === 'CONTAINER_OPEN' && bt.kind === '{') depth++
            else if (bt.type === 'CONTAINER_CLOSE' && bt.kind === '}') { depth--; if (depth === 0) break }
            bodyTokens.push(bt)
          }
          // Extract key: "value" or key: value fields
          const fields: Record<string, string> = {}
          for (let j = 0; j < bodyTokens.length; j++) {
            const key = bodyTokens[j]
            if (key?.type !== 'IDENTIFIER') continue
            const colon = bodyTokens[j + 1]
            if (colon?.type !== 'COLON') continue
            const val = bodyTokens[j + 2]
            if (!val) continue
            if (val.type === 'STRING') {
              fields[key.value] = val.value.replace(/^["'`]|["'`]$/g, '')
            } else if (val.type === 'IDENTIFIER') {
              fields[key.value] = val.value
            }
          }
          this.projections.push({
            name,
            root: fields.root ?? '',
            source: fields.source ?? '',
            specOwner: fields.spec_owner ?? '',
            generatorOwner: fields.generator_owner ?? '',
            status: fields.status ?? '',
          })
        }
      }
    } catch {
      // gen/index.spw not found — no projections
    }
  }

  getProjections(): ProjectionEntry[] {
    return this.projections
  }

  getProjectionForFile(filePath: string): ProjectionEntry | null {
    const rel = path.relative(this.workspaceRoot, filePath)
    return this.projections.find(p =>
      rel.startsWith(p.root.replace(/^\.\//, '').replace(/\/$/, ''))
    ) ?? null
  }

  getProjectionsFromSpecOwner(filePath: string): ProjectionEntry[] {
    const rel = path.relative(this.workspaceRoot, filePath)
    const relNorm = './' + rel.replace(/\\/g, '/')
    const relNorm2 = '.spw/' + rel.replace(/\\/g, '/').replace(/^\.spw\//, '')
    return this.projections.filter(p =>
      p.specOwner === relNorm || p.specOwner === relNorm2 || p.specOwner.endsWith('/' + path.basename(filePath))
    )
  }

  // ── Topology ──────────────────────────────────────────────────

  getSubrootForFile(filePath: string): string | null {
    // Prefer topology-derived subroots (from topology.spw)
    for (const [name, { resolvedPath }] of this.topologySubroots) {
      if (filePath === resolvedPath || filePath.startsWith(resolvedPath + path.sep)) {
        return name
      }
    }
    // Fallback: path-pattern heuristics
    const rel = path.relative(this.workspaceRoot, filePath).replace(/\\/g, '/')
    if (rel.startsWith('.spw/biome/')) return 'biome'
    if (rel.startsWith('.spw/harness/')) return 'harness'
    if (rel.startsWith('.spw/gen/') || rel.startsWith('.spw/hot')) return 'hot'
    if (rel.startsWith('.agents/')) return 'agents'
    return null
  }

  getCacheTierForFile(filePath: string): string {
    const sub = this.getSubrootForFile(filePath)
    const rel = path.relative(this.workspaceRoot, filePath).replace(/\\/g, '/')
    if (rel.includes('/query/') || rel.includes('/expr/') || rel.includes('/ops/')) return 'hot'
    if (rel.includes('/algos/') || rel.includes('/style') || rel.includes('/phase')) return 'warm'
    if (rel.includes('/experiments/')) return 'cold'
    if (sub === 'hot') return 'hot'
    if (sub === 'harness') return 'warm'
    return 'warm'
  }

  /** Which editing category does a file belong to? (macro/measurement/prose/runtime) */
  getCategoryForFile(filePath: string): string | null {
    for (const [catName, keys] of this.editingCategories) {
      for (const key of keys) {
        // key format: "biome/spells" or "harness/probes" etc.
        const slashIdx = key.indexOf('/')
        const shelfName = slashIdx >= 0 ? key.slice(0, slashIdx) : key
        const subPath = slashIdx >= 0 ? key.slice(slashIdx + 1) : ''
        const shelfBase = this.shelfRoots.get(shelfName)
        if (!shelfBase) continue
        const target = subPath ? path.join(shelfBase, subPath) : shelfBase
        if (filePath === target || filePath.startsWith(target + path.sep)) {
          return catName
        }
      }
    }
    // Fallback by subroot name
    const sub = this.getSubrootForFile(filePath)
    if (sub === 'biome') return 'macro'
    if (sub === 'harness') return 'measurement'
    if (sub === 'hot') return 'runtime'
    if (sub === 'agents') return 'runtime'
    return null
  }

  /** Which workspace plane owns this file? */
  getWorkspacePlaneForFile(filePath: string): string | null {
    const rel = path.relative(this.workspaceRoot, filePath).replace(/\\/g, '/')
    const spwRel = rel.startsWith('.spw/') ? rel.slice(5) : rel
    if (/^gen\//.test(spwRel)) return 'projection'
    if (/^registries\//.test(spwRel)) return 'register'
    if (/^applications\//.test(spwRel)) return 'application'
    if (/^conventions\//.test(spwRel)) return 'convention'
    if (/^patterns\//.test(spwRel)) return 'pattern'
    if (/^harness\//.test(spwRel)) return 'measurement'
    if (/^literate\//.test(spwRel)) return 'pattern'
    if (/^biome\//.test(spwRel)) return 'biome'
    if (/^(index|workspace|mount|shelves|topology|editing|canon-mount|hot)\.spw$/.test(spwRel)) {
      return 'control'
    }
    return null
  }

  /** True if the file lives in the generated projection surface (.spw/gen/) */
  isGeneratedFile(filePath: string): boolean {
    const rel = path.relative(this.workspaceRoot, filePath).replace(/\\/g, '/')
    return rel.startsWith('.spw/gen/')
  }

  /** The parsed shelf roots from shelves.spw (name → absolute path). */
  getShelfRoots(): Map<string, string> {
    return this.shelfRoots
  }

  // ── Formatting ────────────────────────────────────────────────

  formatDocument(text: string): string {
    return this.formatRange(text, { ensureFinalNewline: true })
  }

  formatRange(text: string, options: { ensureFinalNewline?: boolean } = {}): string {
    return canonicalize(text, {
      ...DEFAULT_FORMAT_OPTIONS,
      ...options,
    }).source
  }

  // ── Spirit sequence helpers ───────────────────────────────────

  getSpiritSequence(): string {
    return SPIRIT_SEQUENCE
  }

  getSpiritPhaseForSigil(sigil: string): string | null {
    const sem = SIGIL_SEMANTICS[sigil]
    if (!sem || sem.phaseIndex < 0) return null

    const phases = SPIRIT_PHASES
    const idx = Math.min(sem.phaseIndex, phases.length - 1)
    const markers = phases.map((p, i) => {
      const safe = escapeMarkdownInline(p)
      return i === idx ? `**${safe}**` : safe
    })
    return markers.join(' ')
  }

  getSigilSemantic(sigil: string): SigilSemantic | null {
    return SIGIL_SEMANTICS[sigil] ?? null
  }

  // ── Root resolution ───────────────────────────────────────────

  getWorkspaceRoot(): string {
    return this.workspaceRoot
  }

  setWorkspaceRoot(root: string): void {
    this.workspaceRoot = root
  }
}

// ── Token-stream analysis ────────────────────────────────────────
//
// Replaces regex-based extraction. Token stream from seed parser is already
// string-aware, comment-aware, and position-precise (1-indexed → 0-indexed).

interface ScopeContext {
  braids: string[]
  frameName: string | null
}

/** Particle sigil → the annotation kind it declares. */
const PARTICLE_KINDS: Record<string, AnnotationKind> = {
  '>': 'anchor',
  ':': 'lens',
  '!': 'intent',
}

/**
 * Read a particle token as an annotation. `#>anchor`, `#:lens`, and `#!intent`
 * each arrive as one PARTICLE carrying its own sigil and name — the lexer
 * stopped emitting them as `#` plus separate pieces, and this index went blind
 * to every header facet until it read the particle directly.
 */
function annotationFromParticle(tok: Token): { kind: AnnotationKind; name: string } | null {
  const kind = PARTICLE_KINDS[String((tok as { kind?: string }).kind)]
  if (!kind) return null
  const name = tok.value.slice(2) // drop the two-character sigil
  return name ? { kind, name } : null
}

function annotationKindFromTokens(
  tokens: Token[],
  hashIdx: number,
): { kind: AnnotationKind; name: string; advance: number } | null {
  // tokens is the non-whitespace subsequence; hashIdx points to OPERATOR('#')
  const next = tokens[hashIdx + 1]
  if (!next) return null

  // ##>name — prompt root anchor: a bare `#` followed by an anchor particle.
  if (next.type === 'PARTICLE' && (next as { kind?: string }).kind === '>') {
    const name = next.value.slice(2)
    if (name) return { kind: 'prompt_root', name, advance: 1 }
  }

  // #topic
  if (next.type === 'IDENTIFIER') {
    return { kind: 'topic', name: next.value, advance: 1 }
  }

  return null
}

function frameNameFromTokens(tokens: Token[]): string | null {
  // tokens is non-whitespace; look for ^["name"] or ^"name" or ^[name]
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]
    if (tok.type !== 'OPERATOR' || tok.kind !== '^') continue

    const next = tokens[i + 1]
    if (!next) continue

    if (next.type === 'CONTAINER_OPEN' && next.kind === '[') {
      const label = tokens[i + 2]
      if (label?.type === 'STRING') {
        return label.value.replace(/^["'`]|["'`]$/g, '')
      }
      if (label?.type === 'IDENTIFIER') {
        return label.value
      }
    }

    if (next.type === 'STRING') {
      return next.value.replace(/^["'`]|["'`]$/g, '')
    }
  }
  return null
}

function analyzeDocumentContext(
  filePath: string,
  text: string,
  parseOutput?: ParseOutput | null,
): { annotations: AnnotationEntry[]; frames: FrameEntry[]; lineContexts: DocumentLineContext[] } {
  const output = parseOutput ?? parse(text, { eventPolicy: 'none', path: filePath })
  return analyzeFromTokens(filePath, text, output.tokens)
}

function analyzeFromTokens(
  filePath: string,
  text: string,
  tokens: Token[],
): { annotations: AnnotationEntry[]; frames: FrameEntry[]; lineContexts: DocumentLineContext[] } {
  const lineCount = text.split('\n').length
  const annotations: AnnotationEntry[] = []
  const frames: FrameEntry[] = []
  const lineContexts: DocumentLineContext[] = new Array(lineCount)

  // Group significant tokens by 0-indexed line
  type LineTokens = { sig: Token[]; opens: number; closes: number }
  const byLine = new Map<number, LineTokens>()

  for (const tok of tokens) {
    if (tok.type === 'WHITESPACE' || tok.type === 'EOF') continue
    const line = tok.span.start.line - 1 // 1-indexed → 0-indexed
    if (line < 0) continue
    let entry = byLine.get(line)
    if (!entry) {
      entry = { sig: [], opens: 0, closes: 0 }
      byLine.set(line, entry)
    }
    entry.sig.push(tok)
    if (tok.type === 'CONTAINER_OPEN' && tok.kind === '{') entry.opens++
    else if (tok.type === 'CONTAINER_CLOSE' && tok.kind === '}') entry.closes++
  }

  const scopes: ScopeContext[] = [{ braids: [], frameName: null }]

  for (let i = 0; i < lineCount; i++) {
    const entry = byLine.get(i)
    const sig = entry?.sig ?? []

    const frameName = frameNameFromTokens(sig)
    const activeFramePath = scopes.flatMap(s => s.frameName ? [s.frameName] : [])
    const framePath = frameName ? [...activeFramePath, frameName] : activeFramePath
    const ambientBraids = scopes.flatMap(s => s.braids)
    const localBraids: string[] = []

    if (frameName) {
      frames.push({ file: filePath, line: i, name: frameName, framePath })
    }

    // Extract annotations from this line's tokens
    for (let j = 0; j < sig.length; j++) {
      const tok = sig[j]
      // ~#name(reading) — one APPOSITION token. Indexed for lookup and search,
      // but kept out of the line's braids: a reading describes the form beside
      // it, not the field that the following lines inherit.
      if (tok.type === 'APPOSITION') {
        const apposition = annotationFromApposition(tok)
        if (!apposition) continue
        annotations.push({
          file: filePath,
          line: i,
          kind: 'apposition',
          name: apposition.name,
          body: apposition.body,
          sectionLabel: framePath[framePath.length - 1],
          framePath,
        })
        continue
      }
      // ~#name — produced as ANNOTATION token (value = '~#identifier')
      if (tok.type === 'ANNOTATION') {
        const name = tok.value.startsWith('~#') ? tok.value.slice(2) : tok.value
        localBraids.push(`#${name}`)
        annotations.push({
          file: filePath,
          line: i,
          kind: 'topic',
          name,
          sectionLabel: framePath[framePath.length - 1],
          framePath,
        })
        continue
      }
      // #>anchor / #:lens / #!intent — one particle token each.
      if (tok.type === 'PARTICLE') {
        const particle = annotationFromParticle(tok)
        if (!particle) continue
        localBraids.push(`${BRAID_PREFIX[particle.kind]}${particle.name}`)
        annotations.push({
          file: filePath,
          line: i,
          kind: particle.kind,
          name: particle.name,
          sectionLabel: framePath[framePath.length - 1],
          framePath,
        })
        continue
      }

      if (tok.type !== 'OPERATOR' || tok.kind !== '#') continue
      const result = annotationKindFromTokens(sig, j)
      if (!result) continue
      localBraids.push(`${BRAID_PREFIX[result.kind]}${result.name}`)
      annotations.push({
        file: filePath,
        line: i,
        kind: result.kind,
        name: result.name,
        sectionLabel: framePath[framePath.length - 1],
        framePath,
      })
      j += result.advance
    }

    lineContexts[i] = {
      framePath,
      ambientBraids,
      localBraids: [...localBraids],
      enteredFrame: frameName,
      deltaBraids: [...localBraids],
    }

    const opens = entry?.opens ?? 0
    const closes = entry?.closes ?? 0

    if (opens > 0) {
      for (let j = 0; j < opens; j++) {
        scopes.push({ braids: j === 0 ? [...localBraids] : [], frameName: j === 0 ? frameName : null })
      }
    } else if (localBraids.length > 0) {
      scopes[scopes.length - 1].braids.push(...localBraids)
    }
    for (let j = 0; j < closes; j++) {
      if (scopes.length > 1) scopes.pop()
    }
  }

  return { annotations, frames, lineContexts }
}
