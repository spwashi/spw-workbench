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

export interface SourceNormalizationData {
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
  const { at, ...parseOptions } = options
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
  } else if (at === undefined || rewritten || !Number.isSafeInteger(at) || at < 0 || at >= source.length) {
    data.onf = normalizeToONF(ast)
    if (at !== undefined) {
      data.focus = { offset: at, status: 'unmapped', reason: rewritten ? 'preparation-changed-text' : 'outside-source' }
    }
  } else {
    const { onf, focus } = normalizeAt(ast, at)
    data.onf = onf
    data.focus = focus
  }

  const included = ['original', 'prepared', 'offsetUnit', 'spanMapping', 'rewrites']
  if (data.onf) included.push('onf')
  if (data.reason) included.push('reason')
  if (data.focus) included.push('focus')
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

function normalizeAt(ast: ASTNode, offset: number): { onf: ONFNode; focus: NormalizationFocus } {
  const selected: { input?: ASTNode; width: number; outputs: Set<ONFNode> } = {
    width: Infinity,
    outputs: new Set(),
  }
  const onf = observeNormalization(ast, (input, output) => {
    const { start, end } = input.span
    if (offset < start.offset || offset >= end.offset) return
    const width = end.offset - start.offset
    // The observer is postorder, so an enclosing wrapper loses equal-span ties.
    if (width < selected.width) {
      selected.input = input
      selected.width = width
      selected.outputs.clear()
    }
    if (selected.input === input) selected.outputs.add(output)
  })

  if (!selected.input) return { onf, focus: { offset, status: 'unmapped', reason: 'no-source-node' } }
  const source: SourceSelection = { node: selected.input.type, span: selected.input.span }
  const matches: Array<{ path: number[]; sigil: ONFNode['sigil'] }> = []
  const path: number[] = []
  function find(node: ONFNode): void {
    if (selected.outputs.has(node)) matches.push({ path: path.slice(), sigil: node.sigil })
    for (const [index, arg] of node.args.entries()) {
      path.push(index)
      find(arg)
      path.pop()
    }
  }
  find(onf)
  return {
    onf,
    focus: matches.length
      ? { offset, status: 'mapped', source, onf: matches }
      : { offset, status: 'unmapped', source, reason: 'no-onf-argument' },
  }
}
