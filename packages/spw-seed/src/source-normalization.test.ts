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

  it('maps unchanged spans back to authored UTF-16 offsets and marks desugared sub-nodes generated on pantry{water, bowl{}}', () => {
    const source = 'pantry{water, bowl{}}'
    const records: string[] = []
    const products = produceNormalizedSourceProducts(source, { at: source.indexOf('bowl') }, product => {
      records.push(`${product.stage} ${product.sequence.index}/${product.sequence.total} ${product.coordinateSpace}`)
    })
    const norm = products.at(-1)!
    if (norm.product !== SOURCE_NORMALIZE_PRODUCT) throw new Error('Expected a normalize product')
    expect(records).toEqual(['lex 1/3 prepared', 'parse 2/3 prepared', 'normalize 3/3 prepared'])
    expect(norm.data).toMatchObject({
      prepared: { text: 'pantry{water, {_bowl }_bowl}' },
      spanMapping: 'mapped',
      rewrites: {
        desugar: true,
        dialect: false,
        spans: [{ rule: 'label-sugar', authoredStart: 14, authoredEnd: 20, preparedStart: 14, preparedEnd: 27 }],
      },
      focus: {
        status: 'unmapped',
        reason: 'preparation-changed-text',
        rewrite: {
          rule: 'label-sugar',
          authored: { start: { offset: 14 }, end: { offset: 20 } },
          prepared: { start: { offset: 14 }, end: { offset: 27 } },
        },
      },
    })
    expect(norm.data).toHaveProperty('onf')
    // Unchanged `water` maps directly to its authored UTF-16 span [7, 12).
    const waterFocus = normalized(source, source.indexOf('water')).data.focus
    expect(waterFocus).toMatchObject({
      status: 'mapped',
      origin: 'authored',
      source: { node: 'Identifier', span: { start: { offset: 7 }, end: { offset: 12 } } },
      onf: [{ path: [1, 0], sigil: '_' }],
    })
    // Every ONF node has honest span provenance: authored/rewritten keep original UTF-16 ranges,
    // while generated {_bowl } and _bowl never silently emit prepared offsets as authored spans.
    const byPath = new Map(norm.data.onfSpans!.map(entry => [entry.path.join('.'), entry]))
    expect(byPath.get('')).toMatchObject({
      status: 'rewritten',
      authored: { start: { offset: 0 }, end: { offset: 21 } },
      prepared: { start: { offset: 0 }, end: { offset: 28 } },
    })
    expect(byPath.get('0')).toMatchObject({
      status: 'authored',
      authored: { start: { offset: 0 }, end: { offset: 6 } },
    })
    expect(byPath.get('1.0')).toMatchObject({
      status: 'authored',
      authored: { start: { offset: 7 }, end: { offset: 12 } },
    })
    expect(byPath.get('1.1')).toMatchObject({
      status: 'generated',
      rewriteRule: 'label-sugar',
      enclosingAuthored: { start: { offset: 14 }, end: { offset: 20 } },
      prepared: { start: { offset: 14 }, end: { offset: 22 } },
    })
    expect(byPath.get('1.1')?.authored).toBeUndefined()
    expect(byPath.get('1.2')).toMatchObject({
      status: 'generated',
      rewriteRule: 'label-sugar',
      enclosingAuthored: { start: { offset: 14 }, end: { offset: 20 } },
      prepared: { start: { offset: 22 }, end: { offset: 27 } },
    })
    expect(byPath.get('1.2')?.authored).toBeUndefined()
  })

  it('maps 1:1 desugar rewrites (intrinsic-sugar, guillemet) to their exact authored UTF-16 ranges', () => {
    const source = 'pantry{?_fetch, «hi»}'
    const fetchAt = source.indexOf('?_fetch')
    const hiAt = source.indexOf('«hi»')
    expect(normalized(source, fetchAt).data.focus).toMatchObject({
      status: 'mapped',
      origin: 'rewritten',
      rewriteRule: 'intrinsic-sugar',
      source: { node: 'Operation', span: { start: { offset: fetchAt }, end: { offset: fetchAt + 7 } } },
    })
    expect(normalized(source, hiAt).data.focus).toMatchObject({
      status: 'mapped',
      origin: 'rewritten',
      rewriteRule: 'guillemet',
      source: { node: 'Literal', span: { start: { offset: hiAt }, end: { offset: hiAt + 4 } } },
    })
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
    expect(product.data.onfSpans?.every(entry => entry.status === 'unmapped' && entry.authored === undefined)).toBe(true)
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
    const data = mapped(text)
    const ops = data.occurrences!.filter(row => row.node === 'Operation')
    expect(ops.map(row => [row.span.start.offset, row.span.end.offset])).toEqual([[7, 17], [19, 30]])
    const onfByPath = new Map(data.onfSpans!.map(entry => [entry.path.join('.'), entry]))
    expect(onfByPath.get('1.0')).toMatchObject({ status: 'authored', authored: { start: { offset: 7 }, end: { offset: 17 } } })
    expect(onfByPath.get('1.1')).toMatchObject({ status: 'authored', authored: { start: { offset: 19 }, end: { offset: 30 } } })
    expect(mapped('!["hello"]').occurrences).toContainEqual(expect.objectContaining({ node: 'Literal', onf: [] }))
    // Desugared pantry{bowl{}} keeps authored `pantry` [0, 6) and excludes generated `_bowl` tokens.
    const desugaredOccurrences = mapped('pantry{bowl{}}').occurrences!
    expect(desugaredOccurrences.map(row => [row.node, row.span.start.offset, row.span.end.offset, row.origin])).toEqual([
      ['Identifier', 0, 6, 'authored'],
    ])
    expect(mapped('outer{open').occurrences).toBeUndefined()
  })
})
