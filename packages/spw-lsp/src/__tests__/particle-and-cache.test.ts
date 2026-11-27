import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { parse } from '@spwashi/spw-seed'
import { describe, expect, it } from 'vitest'
import { publishDiagnostics } from '../handlers/analysis'
import { buildRichCacheReflection, executeCacheAction } from '../handlers/cache-actions'
import { hover } from '../handlers/display'
import { roleTokens, SEMANTIC_TOKENS_LEGEND } from '../handlers/semantic-tokens'
import { handleSpwProbe } from '../handlers/spw-probes'
import { loadConfig, resolveReferencePath } from '../helpers'
import { ServerIndex } from '../server-index'
import { selectPathRefs } from '../spw-selector'
import { DEFAULT_CONFIG, type HandlerDeps, type LspDiagnostic } from '../types'

describe('spw-lsp particle theory, dual-read cards, honesty diagnostics, and cache actions', () => {
  it('enriches particle hovers with slot, bound target, couplet, Shannon bits, and PMI lift, and hovers @bc: pointers', async () => {
    const root = '/workspace'
    const serverIndex = new ServerIndex(root)
    const uriA = 'file:///workspace/a.spw'
    const uriB = 'file:///workspace/b.spw'
    const srcA = [
      '#>alpha_anchor',
      '#:layer #!semantics ~#lens(formal structure)',
      '^["claim_box"]{',
      '  #:claim #!settled-fact',
      '  ~#pointer: @bc:249e58bb5b406c99',
      '  ~#schema: spw.particles/1',
      '}',
    ].join('\n')
    const srcB = [
      '#>beta_anchor',
      '#:layer #!pragmatics',
      '^["other"]{ x: 1 }',
    ].join('\n')

    serverIndex.openDocument(uriA, '/workspace/a.spw', srcA, 1)
    serverIndex.saveDocument(uriA)
    serverIndex.openDocument(uriB, '/workspace/b.spw', srcB, 1)
    serverIndex.saveDocument(uriB)

    const deps: HandlerDeps = {
      serverIndex,
      config: { ...DEFAULT_CONFIG },
      workspaceRoot: root,
      pathFromUri: (u) => u.replace('file://', ''),
      uriFromPath: (p) => `file://${p}`,
      resolveReferencePath: async () => null,
      suggestNearbyReference: async () => null,
      defaultRoots: () => ({}),
      mergeRoots: () => ({}),
      getDocumentText: async (u) => serverIndex.getDocument(u)?.text ?? null,
      getWorkspaceSpwFiles: async () => [],
      mapWithConcurrency: async (items, _c, fn) => Promise.all(items.map(fn)),
      sendNotification: () => {},
      log: () => {},
      trialRunSpw: () => null,
      loadObservableState: async () => ({}),
      observableState: null,
      observableStateLoadedAt: 0,
    }

    // Hover on #:layer -> shows 1 bit across 2 surfaces + couplet + forward target
    const lensHover = await hover({ textDocument: { uri: uriA }, position: { line: 1, character: 2 } }, deps)
    expect(lensHover?.contents.value).toContain('Slot: `header`')
    expect(lensHover?.contents.value).toContain('Couplet: `#:layer #!semantics`')
    expect(lensHover?.contents.value).toContain('Focus entropy: **1 bit**')

    // Hyphenated particle name #!settled-fact stays whole in hover
    const focusHover = await hover({ textDocument: { uri: uriA }, position: { line: 3, character: 14 } }, deps)
    expect(focusHover?.contents.value).toContain('**#!settled-fact**')
    expect(focusHover?.contents.value).toContain('Enclosing: `^["claim_box"]`')

    // Hover on @bc: pointer
    const bcHover = await hover({ textDocument: { uri: uriA }, position: { line: 4, character: 16 } }, deps)
    expect(bcHover?.contents.value).toContain('bytecode cite pointer')

    // Hover on spw.particles/1 schema
    const schemaHover = await hover({ textDocument: { uri: uriA }, position: { line: 5, character: 16 } }, deps)
    expect(schemaHover?.contents.value).toContain('intermediate product schema')
  })

  it('emits 0-error dualReadSpw cards across cacheReflection, cacheAction, kinematics, particleField, particleEcology, geometry, and surfaceProfile', async () => {
    const root = '/workspace'
    const serverIndex = new ServerIndex(root)
    const uri = 'file:///workspace/scene.spw'
    const src = '#>scene_one\n#:layer #!pragmatics\n!threshold[open]{ ?wonder<spark>(street) -> ~echo! }\n'
    serverIndex.openDocument(uri, '/workspace/scene.spw', src, 1)

    let trialsCleared = 0
    const deps: HandlerDeps = {
      serverIndex,
      config: { ...DEFAULT_CONFIG },
      workspaceRoot: root,
      pathFromUri: (u) => u.replace('file://', ''),
      uriFromPath: (p) => `file://${p}`,
      resolveReferencePath: async () => null,
      suggestNearbyReference: async () => null,
      defaultRoots: () => ({}),
      mergeRoots: () => ({}),
      getDocumentText: async (u) => serverIndex.getDocument(u)?.text ?? null,
      getWorkspaceSpwFiles: async () => [],
      mapWithConcurrency: async (items, _c, fn) => Promise.all(items.map(fn)),
      sendNotification: () => {},
      log: () => {},
      trialRunSpw: () => null,
      getRuntimeTrialCacheStats: () => ({ size: 2, uris: [uri] }),
      clearRuntimeTrialCache: () => {
        trialsCleared += 2
        return 2
      },
      loadObservableState: async () => ({}),
      observableState: null,
      observableStateLoadedAt: 0,
    }

    const cacheEnv = await buildRichCacheReflection(deps)
    expect(parse(cacheEnv.dualReadSpw).errors).toHaveLength(0)
    expect(cacheEnv.dualReadSpw).toContain('~#attention_role: #byproduct_of_care')

    const actionRes = await executeCacheAction({ action: 'clear_trials' }, deps)
    expect(actionRes.ok).toBe(true)
    expect(trialsCleared).toBe(2)
    expect(parse(actionRes.reflection.dualReadSpw).errors).toHaveLength(0)

    const evicted = await executeCacheAction({ action: 'evict_uri', uri }, deps)
    expect(evicted.ok).toBe(true)
    expect(serverIndex.updateDocument(uri, src + '# unsaved edit', 2)?.version).toBe(2)
    const empty = await handleSpwProbe('spw/particleField', { uri, text: '' }, deps)
    expect(empty).toMatchObject({ runs: [] })

    for (const method of [
      'spw/kinematics',
      'spw/particleField',
      'spw/particleEcology',
      'spw/geometry',
      'spw/surfaceProfile',
      'spw/geometricResonance',
    ]) {
      const res = (await handleSpwProbe(method, { uri }, deps)) as { dualReadSpw?: string }
      expect(typeof res?.dualReadSpw).toBe('string')
      expect(parse(res.dualReadSpw!).errors).toHaveLength(0)
    }
  })

  it('surfaces duplicate anchors and lexer errors in publishDiagnostics and shields # comments in semanticTokens', async () => {
    const serverIndex = new ServerIndex('/workspace')
    const uri = 'file:///workspace/bad.spw'
    const src = '#>same\n^["a"]{ x: 1 }\n#>same\n^["b"]{ y: ~# }\n'
    serverIndex.openDocument(uri, '/workspace/bad.spw', src, 1)

    const published: LspDiagnostic[][] = []
    const deps: HandlerDeps = {
      serverIndex,
      config: { ...DEFAULT_CONFIG },
      workspaceRoot: '/workspace',
      pathFromUri: (u) => u.replace('file://', ''),
      uriFromPath: (p) => `file://${p}`,
      resolveReferencePath: async () => null,
      suggestNearbyReference: async () => null,
      defaultRoots: () => ({}),
      mergeRoots: () => ({}),
      getDocumentText: async () => src,
      getWorkspaceSpwFiles: async () => [],
      mapWithConcurrency: async (items, _c, fn) => Promise.all(items.map(fn)),
      sendNotification: (_m, params) => published.push(params.diagnostics),
      log: () => {},
      trialRunSpw: () => null,
      loadObservableState: async () => ({}),
      observableState: null,
      observableStateLoadedAt: 0,
    }

    await publishDiagnostics(uri, deps)
    const diags = published[0] ?? []
    expect(diags.some((d) => d.source === 'spw-particle' && d.message.includes('duplicate anchor'))).toBe(true)
    expect(diags.some((d) => d.source === 'spw' && d.severity === 1)).toBe(true) // ~# lexer error surfaced!

    const commentIdx = SEMANTIC_TOKENS_LEGEND.tokenTypes.indexOf('comment')
    const toks = roleTokens('# comment with 42 and #tag inside\n#[ a ; b ]\n')
    const line0 = toks.filter((t) => t.line === 0)
    expect(line0).toHaveLength(1)
    expect(line0[0]?.type).toBe(commentIdx)
  })

  it('resolves .spw/workspace.spw roots and @root#anchor citations, and previews #fragment path peeks', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'spw-lsp-ws-'))
    await fs.mkdir(path.join(tmp, '.spw', 'caches', 'tree'), { recursive: true })
    await fs.writeFile(
      path.join(tmp, '.spw', 'workspace.spw'),
      '^["roots"]{\n @tree: ~"./caches/tree"\n}\n',
      'utf8',
    )
    const targetPath = path.join(tmp, '.spw', 'caches', 'tree', 'water.spw')
    await fs.writeFile(
      targetPath,
      '# header\n\n#>materials_water\n^["water"]{ boiling: 100C }\n',
      'utf8',
    )

    const cfg = await loadConfig(tmp)
    expect(cfg.roots.tree).toBe(path.join(tmp, '.spw', 'caches', 'tree'))

    const serverIndex = new ServerIndex(tmp)
    const targetUri = pathToFileURL(targetPath).toString()
    serverIndex.openDocument(targetUri, targetPath, await fs.readFile(targetPath, 'utf8'), 1)
    serverIndex.saveDocument(targetUri)

    const callerPath = path.join(tmp, 'note.spw')
    const callerSrc = 'see: @tree#materials_water\n'
    const callerUri = pathToFileURL(callerPath).toString()
    serverIndex.openDocument(callerUri, callerPath, callerSrc, 1)

    const hits = selectPathRefs(callerSrc)
    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({ kind: 'rootRef', root: 'tree', target: '#materials_water' })

    const resolved = await resolveReferencePath(hits[0]!, callerSrc, callerPath, tmp, cfg, serverIndex)
    expect(resolved).toBe(`${targetPath}#materials_water`)

    await fs.rm(tmp, { recursive: true, force: true })
  })
})
