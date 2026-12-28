import { describe, expect, it } from 'vitest'
import { FILE_FACTS_SCHEMA } from '@spwashi/spw-seed'
import { ServerIndex } from '../server-index'

describe('ServerIndex FileFactsIR integration', () => {
  it('populates immutable FileFactsIR from the warm parse and invalidates dependent aliases when a target changes', () => {
    const index = new ServerIndex('/tmp/spw-lsp-facts-test')
    const referrerUri = 'file:///tmp/spw-lsp-facts-test/a.spw'
    const referrerPath = '/tmp/spw-lsp-facts-test/a.spw'
    const targetUri = 'file:///tmp/spw-lsp-facts-test/b.spw'
    const targetPath = '/tmp/spw-lsp-facts-test/b.spw'

    const aText = '#>doc_a\n@b: ~"./b.spw#sec"\n^"body"{ claim: "ok" @b }\n'
    const bText = '#>sec\n^"sec"{ ok }\n'

    const docA = index.openDocument(referrerUri, referrerPath, aText, 1)
    index.openDocument(targetUri, targetPath, bText, 1)

    const factsA = index.getFileFacts(referrerUri)
    expect(factsA?.schema).toBe(FILE_FACTS_SCHEMA)
    expect(factsA?.aliases).toHaveLength(1)
    expect(factsA?.aliases[0]?.name).toBe('b')
    expect(factsA?.claims).toHaveLength(1)

    // View/session fields live on DocumentState, never inside immutable FileFactsIR.
    expect(docA.visits).toBe(1)
    expect('visits' in (factsA as unknown as Record<string, unknown>)).toBe(false)
    expect('tier' in (factsA as unknown as Record<string, unknown>)).toBe(false)

    // Register a path-dependent alias resolution for a.spw -> b.spw.
    const store = index.getFileFactsStore()
    store.setAliasResolution(referrerPath, 'b', targetPath, { anchorExists: true })
    expect(store.getAliasResolution(referrerPath, 'b')?.value).toEqual({ anchorExists: true })

    // Editing b.spw invalidates a.spw's dependent alias resolution even though a.spw is byte-identical.
    index.updateDocument(targetUri, '#>renamed\n^"renamed"{ ok }\n', 2)
    expect(store.getAliasResolution(referrerPath, 'b')).toBeUndefined()
    expect(index.getFileFacts(referrerUri)).toBe(factsA)
  })
})
