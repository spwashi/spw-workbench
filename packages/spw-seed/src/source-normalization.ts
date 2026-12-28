import { walkAST } from './instrumentation/audit'
import { sha256Hex } from './canonical/content-hash'
import { buildProgressiveProduct, type ProgressiveProductRecord } from './ir/progressive'
import {
  desugarWithMap,
  mapAuthoredOffsetToPrepared,
  mapPreparedSpanToAuthored,
  normalizeToONF,
  observeNormalization,
  spanFromOffsets,
  type DesugarRewriteSpan,
  type DesugarRule,
  type ONFNode,
} from './normalize'
import { produceSourceProducts, type SourceProduct, type SourceProductOptions } from './parser'
import type { ASTNode, Span } from './types'

export const SOURCE_NORMALIZE_PRODUCT = 'source.normalize/1' as const

type CoordinateSpace = 'authored' | 'prepared'

type SourceSelection = {
  node: ASTNode['type']
  span: Span
}

export type ONFSpanStatus = 'authored' | 'rewritten' | 'generated' | 'unmapped'

/**
 * Original UTF-16 span entry for one ONF node path.
 * `authored` is present ONLY when the mapping to original authored text is known
 * (`status: 'authored' | 'rewritten'`); generated and dialect-unmapped nodes never
 * silently emit prepared offsets as authored spans.
 */
export interface ONFSpanEntry {
  path: number[]
  sigil: ONFNode['sigil']
  status: ONFSpanStatus
  authored?: Span
  enclosingAuthored?: Span
  prepared?: Span
  rewriteRule?: DesugarRule
}

export type NormalizationFocus =
  | {
      offset: number
      status: 'mapped'
      origin?: 'authored' | 'rewritten'
      source: SourceSelection
      preparedSpan?: Span
      rewriteRule?: DesugarRule
      onf: Array<{ path: number[]; sigil: ONFNode['sigil'] }>
    }
  | {
      offset: number
      status: 'unmapped'
      reason: 'incomplete-structure' | 'preparation-changed-text' | 'outside-source' | 'no-source-node' | 'no-onf-argument'
      source?: SourceSelection
      rewrite?: { rule: DesugarRule; authored: Span; prepared: Span }
    }

export type SourceOccurrence = SourceSelection & {
  /** Whether the authored range passed through unchanged or came from a known desugar rewrite. */
  origin?: 'authored' | 'rewritten'
  /** Prepared-source span when `origin === 'rewritten'`. */
  preparedSpan?: Span
  /** Empty for written nodes omitted from the normalized argument tree. */
  onf: Array<{ path: number[]; sigil: ONFNode['sigil'] }>
}

export interface SourceNormalizationData {
  /** Only present when requested and authored spans are recoverable (`identity` or `mapped`). */
  occurrences?: SourceOccurrence[]
  /** Per-ONF-node span provenance (`authored`, `rewritten`, `generated`, or `unmapped`). */
  onfSpans?: ONFSpanEntry[]
  original: { uri: string; length: number; sha256: string }
  prepared: { length: number; sha256: string; text?: string }
  offsetUnit: 'utf16'
  spanMapping: 'identity' | 'mapped' | 'unmapped'
  rewrites: { desugar: boolean; dialect: boolean; spans?: DesugarRewriteSpan[] }
  onf?: ONFNode
  reason?: 'incomplete-structure'
  focus?: NormalizationFocus
}

export type SourceNormalizeProduct = ProgressiveProductRecord<
  typeof SOURCE_NORMALIZE_PRODUCT,
  'normalize',
  SourceNormalizationData
> & { coordinateSpace: CoordinateSpace }

export type NormalizingSourceProduct = (SourceProduct & { coordinateSpace?: CoordinateSpace }) | SourceNormalizeProduct

export interface NormalizeSourceOptions extends Pick<SourceProductOptions, 'uri' | 'path' | 'dialect' | 'eventPolicy'> {
  /** Zero-based UTF-16 offset in the original source. */
  at?: number
  /** Collect authored occurrences in source order, including repeated references. */
  occurrences?: boolean
}

/**
 * Inspect the runtime's default preparation and normalization without creating a
 * register bank or interpreting the result. Keep this deeper entry out of the
 * parser's normal lexical and structural path.
 */
export function produceNormalizedSourceProducts(
  source: string,
  options: NormalizeSourceOptions = {},
  observe?: (product: NormalizingSourceProduct) => void,
): NormalizingSourceProduct[] {
  const startedAt = performance.now()
  const desugaredResult = desugarWithMap(source)
  const desugared = desugaredResult.source
  const didDesugar = desugaredResult.changed
  const desugarElapsedMs = performance.now() - startedAt
  const products: NormalizingSourceProduct[] = []
  const publish = (product: NormalizingSourceProduct) => {
    products.push(product)
    observe?.(product)
  }
  const { at, occurrences, ...parseOptions } = options
  const read = produceSourceProducts(desugared, { ...parseOptions, through: 'structure' }, product => {
    publish({
      ...product,
      sequence: { index: product.sequence.index, total: 3 },
      elapsedMs: product.elapsedMs + desugarElapsedMs,
      coordinateSpace: didDesugar || product.data.profile.dialectPreprocessed ? 'prepared' : 'authored',
    })
  })
  const parsed = read.output
  const didDialectPreprocess = parsed?.dialectPreprocessed === true
  const rewritten = didDesugar || didDialectPreprocess
  const spanMapping: SourceNormalizationData['spanMapping'] = didDialectPreprocess
    ? 'unmapped'
    : didDesugar
      ? 'mapped'
      : 'identity'
  const coordinateSpace: CoordinateSpace = rewritten ? 'prepared' : 'authored'
  const originalHash = sha256Hex(source)
  const data: SourceNormalizationData = {
    original: { uri: options.uri ?? options.path ?? '<memory>', length: source.length, sha256: originalHash },
    prepared: rewritten
      ? { length: read.preparedSource.length, sha256: sha256Hex(read.preparedSource), text: read.preparedSource }
      : { length: source.length, sha256: originalHash },
    offsetUnit: 'utf16',
    spanMapping,
    rewrites: {
      desugar: didDesugar,
      dialect: didDialectPreprocess,
      ...(didDesugar ? { spans: desugaredResult.rewrites } : {}),
    },
  }

  const ast = parsed?.success && parsed.completeness.complete && parsed.errors.length === 0 ? parsed.ast : undefined
  if (!ast) {
    data.reason = 'incomplete-structure'
    if (at !== undefined) data.focus = { offset: at, status: 'unmapped', reason: data.reason }
  } else {
    const valid = at !== undefined && Number.isSafeInteger(at) && at >= 0 && at < source.length
    if (spanMapping === 'unmapped') {
      Object.assign(data, normalizeUnmapped(ast))
    } else {
      Object.assign(
        data,
        normalizeWithSpans(
          ast,
          source,
          desugared,
          desugaredResult.rewrites,
          valid ? at : undefined,
          Boolean(occurrences),
        ),
      )
    }
    if (at !== undefined && !data.focus) {
      data.focus = {
        offset: at,
        status: 'unmapped',
        reason: spanMapping === 'unmapped' ? 'preparation-changed-text' : 'outside-source',
      }
    }
  }

  const included = ['original', 'prepared', 'offsetUnit', 'spanMapping', 'rewrites']
  if (data.onf) included.push('onf')
  if (data.onfSpans) included.push('onfSpans')
  if (data.reason) included.push('reason')
  if (data.focus) included.push('focus')
  if (data.occurrences) included.push('occurrences')
  publish({
    ...buildProgressiveProduct({
      product: SOURCE_NORMALIZE_PRODUCT,
      revision: 1,
      ir: 'onf',
      sequence: { index: 3, total: 3 },
      stage: 'normalize',
      included,
      omitted: data.onf ? [] : ['onf'],
      deferred: ['interpret'],
      elapsedMs: performance.now() - startedAt,
      data,
    }),
    coordinateSpace,
  })
  return products
}

function normalizeUnmapped(ast: ASTNode): Pick<SourceNormalizationData, 'onf' | 'onfSpans'> {
  const firstInputByOnf = new Map<ONFNode, ASTNode>()
  const onf = observeNormalization(ast, (input, output) => {
    if (!firstInputByOnf.has(output)) firstInputByOnf.set(output, input)
  })
  const onfSpans: ONFSpanEntry[] = []
  const path: number[] = []
  function walk(node: ONFNode): void {
    const input = firstInputByOnf.get(node)
    onfSpans.push({
      path: path.slice(),
      sigil: node.sigil,
      status: 'unmapped',
      ...(input ? { prepared: input.span } : {}),
    })
    for (const [index, arg] of node.args.entries()) {
      path.push(index)
      walk(arg)
      path.pop()
    }
  }
  walk(onf)
  return { onf, onfSpans }
}

function normalizeWithSpans(
  ast: ASTNode,
  authoredText: string,
  preparedText: string,
  rewrites: readonly DesugarRewriteSpan[],
  offset?: number,
  collect = false,
): Pick<SourceNormalizationData, 'onf' | 'onfSpans' | 'focus' | 'occurrences'> {
  const hasRewrites = rewrites.length > 0
  const outputs = new Map<ONFNode, SourceOccurrence[]>()
  const written = new Map<ASTNode, SourceOccurrence>()
  const firstInputByOnf = new Map<ONFNode, ASTNode>()

  if (collect) {
    walkAST(ast, node => {
      if (!['Identifier', 'Operation', 'Reference', 'PathRef', 'Literal'].includes(node.type)) return
      if (!hasRewrites) {
        written.set(node, { node: node.type, span: node.span, onf: [] })
        return
      }
      const mapped = mapPreparedSpanToAuthored(node.span, rewrites, authoredText)
      // Never emit generated sub-nodes with prepared offsets into authored occurrences.
      if (mapped.status === 'authored') {
        written.set(node, { node: node.type, span: mapped.authored, origin: 'authored', onf: [] })
      } else if (mapped.status === 'rewritten') {
        written.set(node, {
          node: node.type,
          span: mapped.authored,
          origin: 'rewritten',
          preparedSpan: mapped.prepared,
          onf: [],
        })
      }
    })
  }

  const offsetMap = offset !== undefined ? mapAuthoredOffsetToPrepared(offset, rewrites) : undefined
  let selected: ASTNode | undefined
  let selectedMapping: ReturnType<typeof mapPreparedSpanToAuthored> | undefined
  let width = Infinity
  const focused = new Set<ONFNode>()

  const onf = observeNormalization(ast, (input, output) => {
    if (!firstInputByOnf.has(output)) firstInputByOnf.set(output, input)

    const row = written.get(input)
    if (row) {
      const rows = outputs.get(output)
      if (rows) rows.push(row)
      else outputs.set(output, [row])
    }

    if (!offsetMap) return
    const { start, end } = input.span
    if (offsetMap.status === 'authored') {
      const pOffset = offsetMap.preparedOffset
      if (pOffset < start.offset || pOffset >= end.offset) return
      const mapped = hasRewrites ? mapPreparedSpanToAuthored(input.span, rewrites, authoredText) : undefined
      if (mapped && mapped.status === 'generated') return
      // Postorder gives the innermost node priority on equal spans.
      if (end.offset - start.offset < width) {
        selected = input
        selectedMapping = mapped
        width = end.offset - start.offset
        focused.clear()
      }
      if (selected === input) focused.add(output)
    } else {
      // Authored offset landed inside a desugared rewrite: only select a prepared node
      // that corresponds exactly to the full rewrite span (never a split generated fragment).
      const edit = offsetMap.edit
      if (start.offset !== edit.preparedStart || end.offset !== edit.preparedEnd) return
      if (!selected) {
        selected = input
        selectedMapping = mapPreparedSpanToAuthored(input.span, rewrites, authoredText)
        width = end.offset - start.offset
        focused.clear()
      }
      if (selected === input) focused.add(output)
    }
  })

  const matches: SourceOccurrence['onf'] = []
  const onfSpans: ONFSpanEntry[] = []
  const path: number[] = []
  function find(node: ONFNode): void {
    const currentPath = path.slice()
    const input = firstInputByOnf.get(node)
    if (!input) {
      onfSpans.push({ path: currentPath, sigil: node.sigil, status: 'generated' })
    } else if (!hasRewrites) {
      onfSpans.push({
        path: currentPath,
        sigil: node.sigil,
        status: 'authored',
        authored: input.span,
      })
    } else {
      const mapped = mapPreparedSpanToAuthored(input.span, rewrites, authoredText)
      if (mapped.status === 'authored') {
        onfSpans.push({
          path: currentPath,
          sigil: node.sigil,
          status: 'authored',
          authored: mapped.authored,
        })
      } else if (mapped.status === 'rewritten') {
        onfSpans.push({
          path: currentPath,
          sigil: node.sigil,
          status: 'rewritten',
          authored: mapped.authored,
          prepared: mapped.prepared,
          ...(mapped.rewriteRule ? { rewriteRule: mapped.rewriteRule } : {}),
        })
      } else {
        onfSpans.push({
          path: currentPath,
          sigil: node.sigil,
          status: 'generated',
          enclosingAuthored: mapped.enclosingAuthored,
          prepared: mapped.prepared,
          rewriteRule: mapped.rewriteRule,
        })
      }
    }

    const rows = outputs.get(node)
    if (rows || focused.has(node)) {
      const match = { path: currentPath, sigil: node.sigil }
      if (focused.has(node)) matches.push(match)
      for (const row of rows ?? []) row.onf.push(match)
    }
    for (const [index, arg] of node.args.entries()) {
      path.push(index)
      find(arg)
      path.pop()
    }
  }
  find(onf)

  const result: Pick<SourceNormalizationData, 'onf' | 'onfSpans' | 'focus' | 'occurrences'> = { onf, onfSpans }
  if (collect) result.occurrences = [...written.values()].sort((a, b) => a.span.start.offset - b.span.start.offset)
  if (offset !== undefined) {
    if (!selected) {
      if (offsetMap?.status === 'rewritten') {
        const edit = offsetMap.edit
        result.focus = {
          offset,
          status: 'unmapped',
          reason: 'preparation-changed-text',
          rewrite: {
            rule: edit.rule,
            authored: spanFromOffsets(authoredText, edit.authoredStart, edit.authoredEnd),
            prepared: spanFromOffsets(preparedText, edit.preparedStart, edit.preparedEnd),
          },
        }
      } else {
        result.focus = { offset, status: 'unmapped', reason: 'no-source-node' }
      }
    } else {
      const authoredSpan = selectedMapping && (selectedMapping.status === 'authored' || selectedMapping.status === 'rewritten')
        ? selectedMapping.authored
        : selected.span
      const source = { node: selected.type, span: authoredSpan }
      const origin = selectedMapping?.status === 'rewritten' ? 'rewritten' : hasRewrites ? 'authored' : undefined
      const preparedSpan = selectedMapping?.status === 'rewritten' ? selectedMapping.prepared : undefined
      const rewriteRule = selectedMapping?.status === 'rewritten' ? selectedMapping.rewriteRule : undefined
      result.focus = matches.length
        ? {
            offset,
            status: 'mapped',
            ...(origin ? { origin } : {}),
            source,
            ...(preparedSpan ? { preparedSpan } : {}),
            ...(rewriteRule ? { rewriteRule } : {}),
            onf: matches,
          }
        : { offset, status: 'unmapped', source, reason: 'no-onf-argument' }
    }
  }
  return result
}
