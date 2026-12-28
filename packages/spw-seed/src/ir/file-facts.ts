/**
 * Shared FileFactsIR & ResidueIR — content-hashed, immutable syntax facts for
 * spw-cli, spw-lsp, and browser hosts.
 *
 * Boundaries:
 * - Holds immutable syntax/file facts only (sha256, parserVersion, dialect,
 *   anchors, aliases, path citations, references, claims, %measures, wonders,
 *   and parse/projection residue).
 * - Never stores per-view or mutable session state (hover, camera, visit
 *   salience, retention tier).
 * - Dependent alias resolution records live in a separate target-indexed layer
 *   on `FileFactsStore`, so modifying a target file invalidates dependent
 *   alias resolutions even when the referring file is byte-identical.
 */

import { scanMalformedAxes, type MalformedAxisFinding } from '../canonical/annotation-lint'
import { sha256Hex } from '../canonical/content-hash'
import { classifyCitation, type CitationKind } from '../canonical/resolve-citation'
import { walkAST } from '../instrumentation/audit'
import { parse, type KeyHole, type OpenHole, type ParseOutput } from '../parser'
import type { ASTNode, BulletNode, OperationNode, Span } from '../types'

export const FILE_FACTS_SCHEMA = 'spw.file_facts/1' as const
export const RESIDUE_SCHEMA = 'spw.residue/1' as const
export const FILE_FACTS_PARSER_VERSION = '0.3.0' as const

export interface UndatedStreamEntryResidue {
  span: Span
  line: number
  text: string
}

export interface ResidueIR {
  schema: typeof RESIDUE_SCHEMA
  complete: boolean
  proseFallback: boolean
  openHoles: OpenHole[]
  keyHoles: KeyHole[]
  undatedStreamEntries: UndatedStreamEntryResidue[]
  malformedAxes: MalformedAxisFinding[]
  parseErrorCount: number
  parseWarningCount: number
}

export type FileAnchorKind = 'anchor' | 'frame' | 'binding'

export interface FileAnchorFact {
  name: string
  kind: FileAnchorKind
  span: Span
  /** 1-indexed line number. */
  line: number
}

export interface FileAliasFact {
  /** Alias name without leading `@`. */
  name: string
  rawTarget: string
  targetPath: string
  fragment: string | null
  kind: CitationKind
  span: Span
  /** 1-indexed line number. */
  line: number
}

export interface FilePathCitationFact {
  rawTarget: string
  targetPath: string
  fragment: string | null
  kind: CitationKind
  span: Span
  /** 1-indexed line number. */
  line: number
}

export interface FileReferenceFact {
  /** Reference text without leading `@`, e.g. `site/foo#bar` or `signals`. */
  raw: string
  /** First slash-delimited segment. */
  root: string
  span: Span
  /** 1-indexed line number. */
  line: number
  /** True when this reference sits in the key slot of `@name: ~"..."`. */
  isDeclaration: boolean
}

export interface FileClaimFact {
  key: string
  preview: string
  span: Span
  /** 1-indexed line number. */
  line: number
}

export interface FileMeasureFact {
  name: string
  raw: string
  span: Span
  /** 1-indexed line number. */
  line: number
}

export interface FileWonderFact {
  preview: string
  span: Span
  /** 1-indexed line number. */
  line: number
}

export interface FileFactsIR {
  schema: typeof FILE_FACTS_SCHEMA
  sha256: string
  parserVersion: string
  dialect: string
  dialectPreprocessed: boolean
  utf16Length: number
  anchors: FileAnchorFact[]
  aliases: FileAliasFact[]
  pathCitations: FilePathCitationFact[]
  references: FileReferenceFact[]
  claims: FileClaimFact[]
  measures: FileMeasureFact[]
  wonders: FileWonderFact[]
  residue: ResidueIR
}

export interface ExtractFileFactsOptions {
  dialect?: string
  /** Reuse an existing parse output (e.g. warm LSP parse) instead of re-parsing. */
  parseResult?: ParseOutput | null
  /** Pre-computed SHA-256 hex digest if the caller already hashed `source`. */
  sha256?: string
}

export interface FileFactsCacheKey {
  sha256: string
  parserVersion: string
  dialect: string
}

export interface FileFactsLookupResult {
  facts: FileFactsIR
  hit: boolean
  key: string
}

export interface DependentAliasRecord<T = unknown> {
  referringPath: string
  aliasName: string
  targetPath: string
  value: T
}

const CLAIM_KEYS = new Set(['claim', 'thesis', 'invariant', 'assertion'])

function unquote(value: string): string {
  if (
    value.length >= 2 &&
    ((value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith('`') && value.endsWith('`')) ||
      (value.startsWith("'") && value.endsWith("'")))
  ) {
    return value.slice(1, -1)
  }
  return value
}

function slicePreview(source: string, span: Span, maxLen = 120): string {
  const raw = source.slice(span.start.offset, span.end.offset).replace(/\s+/g, ' ').trim()
  return raw.length > maxLen ? `${raw.slice(0, maxLen - 1)}…` : raw
}

function extractPathRefRaw(node: ASTNode): string {
  const pathNode = (node as { path?: { token?: { value?: string } } }).path
  return unquote(pathNode?.token?.value ?? '')
}

function findPathRefInValue(node: ASTNode | undefined): ASTNode | undefined {
  if (!node) return undefined
  if (node.type === 'PathRef') return node
  if (node.type === 'Expression') {
    const terms = (node as { terms?: ASTNode[] }).terms ?? []
    for (const term of terms) {
      if (term.type === 'PathRef') return term
    }
  }
  return undefined
}

function extractFrameAnchorName(op: OperationNode): string | undefined {
  if (op.operatorLabel?.value) return op.operatorLabel.value
  const subject = op.subject as { type?: string; token?: { value?: string } } | undefined
  if (subject?.type === 'Literal' && subject.token?.value) return unquote(subject.token.value)
  if (subject?.type === 'Identifier' && subject.token?.value) return subject.token.value
  const frameContent = op.frame?.content ?? []
  if (frameContent.length === 1) {
    const first = frameContent[0] as { type?: string; token?: { value?: string }; terms?: Array<{ type?: string; token?: { value?: string } }> }
    if (first?.type === 'Literal' && first.token?.value) return unquote(first.token.value)
    if (first?.type === 'Identifier' && first.token?.value) return first.token.value
    if (first?.type === 'Expression' && first.terms?.length === 1) {
      const inner = first.terms[0]
      if (inner?.type === 'Literal' && inner.token?.value) return unquote(inner.token.value)
      if (inner?.type === 'Identifier' && inner.token?.value) return inner.token.value
    }
  }
  return undefined
}

function extractMeasureName(op: OperationNode, source: string): string {
  if (op.operatorLabel?.value) return `%${op.operatorLabel.value}`
  const subject = op.subject as { type?: string; token?: { value?: string } } | undefined
  if (subject?.type === 'Identifier' && subject.token?.value) return `%${subject.token.value}`
  return slicePreview(source, op.span, 40)
}

/**
 * Extract one immutable `FileFactsIR` + `ResidueIR` record from Spw source in a
 * single AST pass (reusing `options.parseResult` when supplied).
 */
export function extractFileFacts(source: string, options: ExtractFileFactsOptions = {}): FileFactsIR {
  const sha256 = options.sha256 ?? sha256Hex(source)
  const parsed = options.parseResult ?? parse(source, { eventPolicy: 'none', dialect: options.dialect })
  const dialect = options.dialect ?? parsed.dialect ?? 'default'

  const anchors: FileAnchorFact[] = []
  const aliases: FileAliasFact[] = []
  const pathCitations: FilePathCitationFact[] = []
  const references: FileReferenceFact[] = []
  const claims: FileClaimFact[] = []
  const measures: FileMeasureFact[] = []
  const wonders: FileWonderFact[] = []
  const undatedStreamEntries: UndatedStreamEntryResidue[] = []

  const declarationRefNodes = new Set<ASTNode>()

  if (parsed.ast) {
    // First mark Reference nodes occupying the key slot of a Binding (`@name: ~"..."`),
    // and harvest aliases, binding anchors, and claim bindings in one traversal.
    walkAST(parsed.ast, node => {
      if (node.type === 'Binding') {
        const binding = node as { key?: ASTNode; value?: ASTNode; span: Span }
        if (binding.key?.type === 'Reference') {
          declarationRefNodes.add(binding.key)
          const rawName = (binding.key as { raw?: string }).raw ?? ''
          const pathNode = findPathRefInValue(binding.value)
          if (rawName && pathNode) {
            const rawTarget = extractPathRefRaw(pathNode)
            const classified = classifyCitation(rawTarget)
            aliases.push({
              name: rawName,
              rawTarget,
              targetPath: classified.targetPath,
              fragment: classified.fragment,
              kind: classified.kind,
              span: binding.span,
              line: binding.span.start.line,
            })
          }
        } else if (binding.key?.type === 'Identifier') {
          const keyName = (binding.key as { token?: { value?: string } }).token?.value ?? ''
          if (keyName) {
            anchors.push({
              name: keyName,
              kind: 'binding',
              span: binding.span,
              line: binding.span.start.line,
            })
            if (CLAIM_KEYS.has(keyName.toLowerCase())) {
              claims.push({
                key: keyName,
                preview: slicePreview(source, binding.span),
                span: binding.span,
                line: binding.span.start.line,
              })
            }
          }
        }
        return
      }

      if (node.type === 'Particle') {
        const particle = node as { aim?: string; name?: { value?: string }; span: Span }
        if (particle.aim === '>' && particle.name?.value) {
          anchors.push({
            name: particle.name.value,
            kind: 'anchor',
            span: particle.span,
            line: particle.span.start.line,
          })
        }
        return
      }

      if (node.type === 'PathRef') {
        const rawTarget = extractPathRefRaw(node)
        const classified = classifyCitation(rawTarget)
        pathCitations.push({
          rawTarget,
          targetPath: classified.targetPath,
          fragment: classified.fragment,
          kind: classified.kind,
          span: node.span,
          line: node.span.start.line,
        })
        return
      }

      if (node.type === 'Reference') {
        const raw = (node as { raw?: string }).raw ?? ''
        if (!raw) return
        const slash = raw.indexOf('/')
        references.push({
          raw,
          root: slash < 0 ? raw : raw.slice(0, slash),
          span: node.span,
          line: node.span.start.line,
          isDeclaration: declarationRefNodes.has(node),
        })
        return
      }

      if (node.type === 'Operation') {
        const op = node as OperationNode
        const sigil = op.operator.value
        if (sigil === '^') {
          const frameName = extractFrameAnchorName(op)
          if (frameName) {
            anchors.push({
              name: frameName,
              kind: 'frame',
              span: op.span,
              line: op.span.start.line,
            })
          }
        } else if (sigil === '%') {
          measures.push({
            name: extractMeasureName(op, source),
            raw: slicePreview(source, op.span, 80),
            span: op.span,
            line: op.span.start.line,
          })
        } else if (sigil === '?') {
          wonders.push({
            preview: slicePreview(source, op.span),
            span: op.span,
            line: op.span.start.line,
          })
        }
        return
      }

      if (node.type === 'Bullet') {
        const bullet = node as BulletNode
        if (bullet.marker?.kind === '>>-undated') {
          undatedStreamEntries.push({
            span: bullet.span,
            line: bullet.span.start.line,
            text: slicePreview(source, bullet.span),
          })
        }
      }
    })
  }

  const residue: ResidueIR = {
    schema: RESIDUE_SCHEMA,
    complete: parsed.completeness.complete,
    proseFallback: parsed.completeness.proseFallback,
    openHoles: parsed.completeness.holes ?? [],
    keyHoles: parsed.completeness.keyHoles ?? [],
    undatedStreamEntries,
    malformedAxes: scanMalformedAxes(source),
    parseErrorCount: parsed.errors.length,
    parseWarningCount: parsed.warnings.length,
  }

  return {
    schema: FILE_FACTS_SCHEMA,
    sha256,
    parserVersion: FILE_FACTS_PARSER_VERSION,
    dialect,
    dialectPreprocessed: parsed.dialectPreprocessed === true,
    utf16Length: source.length,
    anchors,
    aliases,
    pathCitations,
    references,
    claims,
    measures,
    wonders,
    residue,
  }
}

/** Check whether a parsed `FileFactsIR` declares `fragment` as an addressable anchor, frame, or binding. */
export function factsDeclaresAnchor(facts: FileFactsIR, fragment: string): boolean {
  if (!fragment) return false
  return facts.anchors.some(anchor => anchor.name === fragment)
}

export function fileFactsCacheKey(parts: FileFactsCacheKey): string {
  return `${parts.sha256}:${parts.parserVersion}:${parts.dialect}`
}

export interface FileFactsStoreStats {
  entries: number
  hits: number
  misses: number
  aliasDependencies: number
  targetInvalidations: number
}

/**
 * Content-addressed store for immutable `FileFactsIR` records plus a separate
 * target-indexed dependent-alias invalidation layer.
 *
 * - Identical source content in different files shares one immutable `FileFactsIR`.
 * - Per-view state (hover, camera, visit salience) never lives here.
 * - Calling `invalidateTarget(targetPath)` clears cached resolved alias facts for
 *   every referring file pointing at `targetPath`, even if the referring file is
 *   byte-identical.
 */
export class FileFactsStore {
  private readonly maxEntries: number
  private readonly factsByKey = new Map<string, FileFactsIR>()
  private readonly aliasResolutions = new Map<string, Map<string, DependentAliasRecord>>()
  private readonly dependentsByTarget = new Map<string, Set<string>>()
  private hits = 0
  private misses = 0
  private targetInvalidations = 0

  constructor(options: { maxEntries?: number } = {}) {
    this.maxEntries = options.maxEntries ?? 2048
  }

  getOrExtract(source: string, options: ExtractFileFactsOptions = {}): FileFactsLookupResult {
    const sha256 = options.sha256 ?? sha256Hex(source)
    const dialect = options.dialect ?? options.parseResult?.dialect ?? 'default'
    const key = fileFactsCacheKey({ sha256, parserVersion: FILE_FACTS_PARSER_VERSION, dialect })

    const cached = this.factsByKey.get(key)
    if (cached) {
      // Refresh LRU position.
      this.factsByKey.delete(key)
      this.factsByKey.set(key, cached)
      this.hits += 1
      return { facts: cached, hit: true, key }
    }

    const facts = extractFileFacts(source, { ...options, sha256 })
    const actualKey = fileFactsCacheKey({
      sha256: facts.sha256,
      parserVersion: facts.parserVersion,
      dialect: facts.dialect,
    })
    this.factsByKey.set(actualKey, facts)
    if (actualKey !== key) {
      // Also index under requested dialect ('default') so repeat lookups without explicit dialect hit.
      this.factsByKey.set(key, facts)
    }
    while (this.factsByKey.size > this.maxEntries) {
      const oldest = this.factsByKey.keys().next().value
      if (oldest === undefined) break
      this.factsByKey.delete(oldest)
    }
    this.misses += 1
    return { facts, hit: false, key: actualKey }
  }

  /** Record a path-dependent alias resolution so edits to `targetPath` invalidate it. */
  setAliasResolution<T>(referringPath: string, aliasName: string, targetPath: string, value: T): void {
    let byAlias = this.aliasResolutions.get(referringPath)
    if (!byAlias) {
      byAlias = new Map()
      this.aliasResolutions.set(referringPath, byAlias)
    }
    const previous = byAlias.get(aliasName)
    if (previous && previous.targetPath !== targetPath) {
      this.detachDependent(previous.targetPath, referringPath, byAlias, aliasName)
    }
    byAlias.set(aliasName, { referringPath, aliasName, targetPath, value })
    let dependents = this.dependentsByTarget.get(targetPath)
    if (!dependents) {
      dependents = new Set()
      this.dependentsByTarget.set(targetPath, dependents)
    }
    dependents.add(referringPath)
  }

  getAliasResolution<T = unknown>(referringPath: string, aliasName: string): DependentAliasRecord<T> | undefined {
    return this.aliasResolutions.get(referringPath)?.get(aliasName) as DependentAliasRecord<T> | undefined
  }

  /**
   * Invalidate every cached alias resolution that depends on `targetPath`
   * (without evicting the referring file's immutable `FileFactsIR`!).
   * Returns the sorted list of affected referring paths.
   */
  invalidateTarget(targetPath: string): string[] {
    const dependents = this.dependentsByTarget.get(targetPath)
    if (!dependents || dependents.size === 0) return []
    const affected: string[] = []
    for (const referringPath of dependents) {
      const byAlias = this.aliasResolutions.get(referringPath)
      if (!byAlias) continue
      let removed = false
      for (const [aliasName, rec] of [...byAlias.entries()]) {
        if (rec.targetPath === targetPath) {
          byAlias.delete(aliasName)
          removed = true
        }
      }
      if (byAlias.size === 0) this.aliasResolutions.delete(referringPath)
      if (removed) affected.push(referringPath)
    }
    this.dependentsByTarget.delete(targetPath)
    this.targetInvalidations += 1
    return affected.sort()
  }

  /** Clear all alias resolutions owned by `referringPath` (e.g. when referring file itself changes). */
  invalidateReferrer(referringPath: string): void {
    const byAlias = this.aliasResolutions.get(referringPath)
    if (!byAlias) return
    for (const rec of byAlias.values()) {
      const deps = this.dependentsByTarget.get(rec.targetPath)
      deps?.delete(referringPath)
      if (deps && deps.size === 0) this.dependentsByTarget.delete(rec.targetPath)
    }
    this.aliasResolutions.delete(referringPath)
  }

  stats(): FileFactsStoreStats {
    let aliasDependencies = 0
    for (const byAlias of this.aliasResolutions.values()) aliasDependencies += byAlias.size
    return {
      entries: this.factsByKey.size,
      hits: this.hits,
      misses: this.misses,
      aliasDependencies,
      targetInvalidations: this.targetInvalidations,
    }
  }

  clear(): void {
    this.factsByKey.clear()
    this.aliasResolutions.clear()
    this.dependentsByTarget.clear()
    this.hits = 0
    this.misses = 0
    this.targetInvalidations = 0
  }

  private detachDependent(
    oldTarget: string,
    referringPath: string,
    byAlias: Map<string, DependentAliasRecord>,
    replacingAlias: string,
  ): void {
    const stillPoints = [...byAlias.entries()].some(
      ([name, rec]) => name !== replacingAlias && rec.targetPath === oldTarget,
    )
    if (stillPoints) return
    const deps = this.dependentsByTarget.get(oldTarget)
    deps?.delete(referringPath)
    if (deps && deps.size === 0) this.dependentsByTarget.delete(oldTarget)
  }
}
