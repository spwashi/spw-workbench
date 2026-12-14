import { describe, expect, it } from 'vitest'
import { SOURCE_NORMALIZE_PRODUCT, produceNormalizedSourceProducts } from './source-normalization'
import { normalizeToONF } from './normalize'
import { parse } from './parser'

function normalized(source: string, at?: number) {
  const product = produceNormalizedSourceProducts(source, { at, eventPolicy: 'none' }).at(-1)
  if (product?.product !== SOURCE_NORMALIZE_PRODUCT) throw new Error('Expected a normalize product')
  return product
}

describe('source normalization', () => {
  it('follows the selected occurrence and leaves ONF identical to ordinary normalization', () => {
    const source = 'pantry{rice, oats, ~jar{flour, sugar}, *seed}'
    const at = source.indexOf('~jar')
    const product = normalized(source, at)

    expect(product.data.onf).toEqual(normalizeToONF(parse(source).ast!))
    expect(product.data.focus).toMatchObject({
      status: 'mapped',
      offset: 19,
      source: { node: 'Operation', span: { start: { offset: 19 }, end: { offset: 37 } } },
      onf: [{ path: [1, 2], sigil: '~' }],
    })
  })

  it('keeps identical occurrences distinct by authored UTF-16 offset', () => {
    const source = 'pantry{\r\n  "🫙", ~jar{flour}, ~jar{flour}\r\n}'
    const first = source.indexOf('~jar')
    const second = source.lastIndexOf('~jar')
    expect(normalized(source, first).data.focus).toMatchObject({
      status: 'mapped',
      source: { span: { start: { offset: first } } },
      onf: [{ path: [1, 1], sigil: '~' }],
    })
    expect(normalized(source, second).data.focus).toMatchObject({
      status: 'mapped',
      source: { span: { start: { offset: second } } },
      onf: [{ path: [1, 2], sigil: '~' }],
    })
  })

  it('labels lexer and parser positions as prepared before publishing a rewritten ONF', () => {
    const source = 'pantry{water, bowl{}}'
    const records: string[] = []
    const products = produceNormalizedSourceProducts(source, { at: source.indexOf('bowl') }, product => {
      records.push(`${product.stage} ${product.sequence.index}/${product.sequence.total} ${product.coordinateSpace}`)
    })
    const norm = products.at(-1)!
    expect(records).toEqual(['lex 1/3 prepared', 'parse 2/3 prepared', 'normalize 3/3 prepared'])
    expect(norm.data).toMatchObject({
      prepared: { text: 'pantry{water, {_bowl }_bowl}' },
      spanMapping: 'unmapped',
      rewrites: { desugar: true, dialect: false },
      focus: { status: 'unmapped', reason: 'preparation-changed-text' },
    })
    expect(norm.data).toHaveProperty('onf')
  })

  it('separates dialect preparation from desugaring and exposes the prepared text', () => {
    const product = normalized('#:dialect Spw.l\r\npantry{\r\n  rice,   ~jar{\u0022🫙\u0022}\r\n}\r\n', 25)
    expect(product.data).toMatchObject({
      rewrites: { desugar: false, dialect: true },
      spanMapping: 'unmapped',
      focus: { status: 'unmapped', reason: 'preparation-changed-text' },
    })
    expect(product.data.prepared.text).toContain('pantry{ rice, ~jar{"🫙"} }')
    expect(product.data.onf).toBeDefined()
  })

  it('publishes a partial product without normalizing prose fallback', () => {
    const product = normalized('outer{open', 6)
    expect(product.status).toBe('partial')
    expect(product.completeness.omitted).toEqual(['onf'])
    expect(product.data.onf).toBeUndefined()
    expect(product.data.focus).toMatchObject({ status: 'unmapped', reason: 'incomplete-structure' })
  })

  it('discloses a source node lowered into metadata without inventing an argument path', () => {
    const product = normalized('!["hello"]', 3)
    expect(product.data.onf?.frames.value).toBe('"hello"')
    expect(product.data.focus).toMatchObject({
      status: 'unmapped',
      reason: 'no-onf-argument',
      source: { node: 'Literal' },
    })
  })
})

describe('opt-in source occurrences', () => {
  function mapped(source: string, at?: number) {
    const product = produceNormalizedSourceProducts(source, { occurrences: true, at, eventPolicy: 'none' }).at(-1)
    if (product?.product !== SOURCE_NORMALIZE_PRODUCT) throw new Error('Expected a normalize product')
    return product.data
  }

  it('reports repeated references separately without changing focus or ONF', () => {
    const text = 'proof{ @signals, @signals }'
    const result = mapped(text, 17)
    const refs = result.occurrences!.filter(row => row.node === 'Reference')
    expect(refs.map(row => [row.span.start.offset, row.span.end.offset, row.onf])).toEqual([
      [7, 15, [{ path: [1, 0], sigil: '@' }]],
      [17, 25, [{ path: [1, 1], sigil: '@' }]],
    ])
    const plain = normalized(text, 17).data
    expect(plain).not.toHaveProperty('occurrences')
    expect(result.onf).toEqual(plain.onf)
    expect(result.focus).toEqual(plain.focus)
  })

  it('keeps exact ranges and omits invented paths for metadata', () => {
    const text = 'pantry{~jar{rice}, ~jar{flour}}'
    const ops = mapped(text).occurrences!.filter(row => row.node === 'Operation')
    expect(ops.map(row => [row.span.start.offset, row.span.end.offset])).toEqual([[7, 17], [19, 30]])
    expect(mapped('!["hello"]').occurrences).toContainEqual(expect.objectContaining({ node: 'Literal', onf: [] }))
    expect(mapped('pantry{bowl{}}').occurrences).toBeUndefined()
    expect(mapped('outer{open').occurrences).toBeUndefined()
  })
})
