import { walkAST } from './instrumentation/audit'
import { sha256Hex } from './canonical/content-hash'
import { buildProgressiveProduct, type ProgressiveProductRecord } from './ir/progressive'
import { desugar, normalizeToONF, observeNormalization, type ONFNode } from './normalize'
import { produceSourceProducts, type SourceProduct, type SourceProductOptions } from './parser'
import type { ASTNode, Span } from './types'

export const SOURCE_NORMALIZE_PRODUCT = 'source.normalize/1' as const

type CoordinateSpace = 'authored' | 'prepared'

type SourceSelection = {
  node: ASTNode['type']
  span: Span
}

export type NormalizationFocus =
  | { offset: number; status: 'mapped'; source: SourceSelection; onf: Array<{ path: number[]; sigil: ONFNode['sigil'] }> }
  | {
      offset: number
      status: 'unmapped'
      reason: 'incomplete-structure' | 'preparation-changed-text' | 'outside-source' | 'no-source-node' | 'no-onf-argument'
      source?: SourceSelection
    }

export type SourceOccurrence = SourceSelection & {
  /** Empty for written nodes omitted from the normalized argument tree. */
  onf: Array<{ path: number[]; sigil: ONFNode['sigil'] }>
}

export interface SourceNormalizationData {
  /** Only present for a complete, unmodified source when requested. */
  occurrences?: SourceOccurrence[]
  original: { uri: string; length: number; sha256: string }
  prepared: { length: number; sha256: string; text?: string }
  offsetUnit: 'utf16'
  spanMapping: 'identity' | 'unmapped'
  rewrites: { desugar: boolean; dialect: boolean }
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
  const desugared = desugar(source)
  const didDesugar = desugared !== source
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
  const coordinateSpace = rewritten ? 'prepared' : 'authored'
  const originalHash = sha256Hex(source)
  const data: SourceNormalizationData = {
    original: { uri: options.uri ?? options.path ?? '<memory>', length: source.length, sha256: originalHash },
    prepared: rewritten
      ? { length: read.preparedSource.length, sha256: sha256Hex(read.preparedSource), text: read.preparedSource }
      : { length: source.length, sha256: originalHash },
    offsetUnit: 'utf16',
    spanMapping: rewritten ? 'unmapped' : 'identity',
    rewrites: { desugar: didDesugar, dialect: didDialectPreprocess },
  }

  const ast = parsed?.success && parsed.completeness.complete && parsed.errors.length === 0 ? parsed.ast : undefined
  if (!ast) {
    data.reason = 'incomplete-structure'
    if (at !== undefined) data.focus = { offset: at, status: 'unmapped', reason: data.reason }
  } else {
    const valid = at !== undefined && Number.isSafeInteger(at) && at >= 0 && at < source.length
    if (!rewritten && (occurrences || valid)) {
      Object.assign(data, normalizeWithSpans(ast, valid ? at : undefined, occurrences))
    } else {
      data.onf = normalizeToONF(ast)
    }
    if (at !== undefined && !data.focus) {
      data.focus = { offset: at, status: 'unmapped', reason: rewritten ? 'preparation-changed-text' : 'outside-source' }
    }
  }

  const included = ['original', 'prepared', 'offsetUnit', 'spanMapping', 'rewrites']
  if (data.onf) included.push('onf')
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

function normalizeWithSpans(ast: ASTNode, offset?: number, collect = false) {
  const outputs = new Map<ONFNode, SourceOccurrence[]>()
  const written = new Map<ASTNode, SourceOccurrence>()
  if (collect) {
    walkAST(ast, node => {
      if (['Identifier', 'Operation', 'Reference', 'PathRef', 'Literal'].includes(node.type)) {
        written.set(node, { node: node.type, span: node.span, onf: [] })
      }
    })
  }
  let selected: ASTNode | undefined
  let width = Infinity
  const focused = new Set<ONFNode>()
  const onf = observeNormalization(ast, (input, output) => {
    const row = written.get(input)
    if (row) {
      const rows = outputs.get(output)
      if (rows) rows.push(row)
      else outputs.set(output, [row])
    }
    if (offset === undefined) return
    const { start, end } = input.span
    if (offset < start.offset || offset >= end.offset) return
    // Postorder gives the innermost node priority on equal spans.
    if (end.offset - start.offset < width) {
      selected = input
      width = end.offset - start.offset
      focused.clear()
    }
    if (selected === input) focused.add(output)
  })

  const matches: SourceOccurrence['onf'] = []
  const path: number[] = []
  function find(node: ONFNode): void {
    const rows = outputs.get(node)
    if (rows || focused.has(node)) {
      const match = { path: path.slice(), sigil: node.sigil }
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
  const result: Pick<SourceNormalizationData, 'onf' | 'focus' | 'occurrences'> = { onf }
  if (collect) result.occurrences = [...written.values()].sort((a, b) => a.span.start.offset - b.span.start.offset)
  if (offset !== undefined) {
    if (!selected) result.focus = { offset, status: 'unmapped', reason: 'no-source-node' }
    else {
      const source = { node: selected.type, span: selected.span }
      result.focus = matches.length
        ? { offset, status: 'mapped', source, onf: matches }
        : { offset, status: 'unmapped', source, reason: 'no-onf-argument' }
    }
  }
  return result
}
