/**
 * The runtime root stays portable: the interpreter, the pipeline, and the hot
 * session bundle for a browser. Mount resolution and composition evaluation
 * read the filesystem, so they live at @spwashi/spw-runtime/node; a node
 * built-in reaching the root fails here, before a release is cut.
 */

import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { build } from 'esbuild'
import { describe, expect, it } from 'vitest'

const rootDir = path.resolve(__dirname, '../../..')

async function browserBundle(entry: string): Promise<string> {
  const result = await build({
    entryPoints: [path.join(rootDir, entry)],
    absWorkingDir: rootDir,
    bundle: true,
    platform: 'browser',
    format: 'esm',
    write: false,
    logLevel: 'silent',
  })
  return result.outputFiles[0]!.text
}

describe('runtime in a browser', () => {
  it.each(['index', 'pipeline', 'substrate', 'resonance'])('bundles the %s entry with no node built-in', async (entry) => {
    const code = await browserBundle(`packages/spw-runtime/src/${entry}.ts`)
    expect(code).not.toMatch(/from\s*["']node:/)
  })

  it('keeps the node-only surface out of the root', async () => {
    const root = await import('./index')
    const node = await import('./node')
    for (const name of ['loadSpwMountResolution', 'discoverSpwMountResolution', 'evaluateCompositionSource']) {
      expect(name in root, `${name} leaves the root`).toBe(false)
      expect(name in node, `${name} lives in ./node`).toBe(true)
    }
  })
})

// A bundle drops type-only imports, so the bundles above can pass while a
// browser host's type check fails: a type imported from a module that reads
// node:fs asks for Node's types (a host found it so on 2026-12-04, through
// session/consumer.ts and site-install.ts). This walk follows every static
// import and re-export, type-only ones included, and @spwashi/spw-seed into
// seed's source.

const SEED = path.join(rootDir, 'packages/spw-seed/src')
const SPECIFIER = /(?:^|\n)\s*(?:import|export)\b[^'"]*?\bfrom\s*['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)/g
const BUILTINS = new Set(['fs', 'path', 'os', 'child_process', 'url', 'crypto'])

function resolveSpecifier(from: string, spec: string): string | null {
  if (spec === '@spwashi/spw-seed') return path.join(SEED, 'index.ts')
  if (spec.startsWith('@spwashi/spw-seed/')) return path.join(SEED, `${spec.slice('@spwashi/spw-seed/'.length)}.ts`)
  if (!spec.startsWith('.')) return null
  const base = path.resolve(path.dirname(from), spec.replace(/\.(js|ts)$/, ''))
  for (const candidate of [`${base}.ts`, path.join(base, 'index.ts')]) if (existsSync(candidate)) return candidate
  return null
}

/** The Node built-ins any module reachable from an entry imports, types included. */
function nodeImports(entry: string): string[] {
  const seen = new Set<string>()
  const found: string[] = []
  const queue = [path.join(rootDir, entry)]
  while (queue.length) {
    const file = queue.pop()!
    if (seen.has(file)) continue
    seen.add(file)
    for (const match of readFileSync(file, 'utf8').matchAll(SPECIFIER)) {
      const spec = match[1] ?? match[2]!
      if (spec.startsWith('node:') || BUILTINS.has(spec)) found.push(`${path.relative(rootDir, file)} imports ${spec}`)
      else {
        const next = resolveSpecifier(file, spec)
        if (next) queue.push(next)
      }
    }
  }
  return found.sort()
}

describe('runtime and seed types in a browser', () => {
  it.each([
    'packages/spw-runtime/src/index.ts',
    'packages/spw-runtime/src/pipeline.ts',
    'packages/spw-runtime/src/substrate.ts',
    'packages/spw-runtime/src/resonance.ts',
    'packages/spw-seed/src/index.ts',
    'packages/spw-seed/src/reader.ts',
    'packages/spw-seed/src/lite.ts',
    'packages/spw-seed/src/parser.ts',
  ])('reaches no node built-in from %s, type-only imports included', (entry) => {
    expect(nodeImports(entry)).toEqual([])
  })

  it('finds the node-only surface where it lives, so the walk can see one', () => {
    expect(nodeImports('packages/spw-runtime/src/node.ts').length).toBeGreaterThan(0)
  })
})
