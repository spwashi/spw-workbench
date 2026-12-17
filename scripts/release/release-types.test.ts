/**
 * Parser release types — part of `npm run test:parser-release`.
 *
 * Cuts one release into a temp directory and holds its types to the bundles
 * they describe: every script has a facade TypeScript finds beside it, a
 * strict host with no node types compiles against every variant with library
 * checks on, each facade exports exactly the values its script exports, and
 * each facade's stamp is the script's stamp. A hand-written .d.ts is the
 * failure this prevents: one vendored beside reader.min.js had fallen 94
 * exports behind by 2026-12-17.
 */

import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, describe, it } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import ts from 'typescript'
import type { ParserBuildStamp, ParserReleaseManifest } from './build-parser-release'
import { buildVariantTypes, RELEASE_MODULE_SCHEME } from './release-types'

const execFileAsync = promisify(execFile)
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const builder = path.join(rootDir, 'scripts/release/build-parser-release.ts')
const RELEASE = '2026.10.13'
/** A second cut of the same day, for a host that carries two releases at once. */
const SECOND = '2026.10.13-pre.1'
const VARIANTS = ['full', 'lite', 'reader', 'workbench'] as const
const FORMS = ['min', 'debug'] as const

/** A browser host's compiler settings: strict, no node types, library declarations checked. */
const HOST_OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ES2022,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
  strict: true,
  noEmit: true,
  skipLibCheck: false,
  types: [],
}

function diagnosticsText(diagnostics: readonly ts.Diagnostic[]): string {
  return diagnostics
    .slice(0, 8)
    .map((diagnostic) => {
      const where = diagnostic.file
        ? `${path.basename(diagnostic.file.fileName)}:${diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line + 1} `
        : ''
      return `${where}${ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')}`
    })
    .join('\n')
}

/** The value exports TypeScript sees through one facade. */
function typedValueExports(facadePath: string): Set<string> {
  const program = ts.createProgram([facadePath], HOST_OPTIONS)
  const checker = program.getTypeChecker()
  const moduleSymbol = checker.getSymbolAtLocation(program.getSourceFile(facadePath)!)
  assert.ok(moduleSymbol, `${path.basename(facadePath)} is not a module`)
  const values = checker.getExportsOfModule(moduleSymbol).filter((symbol) => {
    const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
    return (target.flags & ts.SymbolFlags.Value) !== 0
  })
  return new Set(values.map((symbol) => symbol.name))
}

describe('bundle:parser types', () => {
  let outRoot = ''
  let releaseDir = ''
  let manifest: ParserReleaseManifest

  before(async () => {
    outRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'spw-parser-release-types-'))
    releaseDir = path.join(outRoot, RELEASE)
    await execFileAsync(process.execPath, ['--import', 'tsx', builder, '--release', RELEASE, '--allow-dirty', '--out', outRoot], {
      cwd: rootDir,
    })
    await execFileAsync(
      process.execPath,
      ['--import', 'tsx', builder, '--pre', '--target', RELEASE, '--allow-dirty', '--out', outRoot],
      { cwd: rootDir },
    )
    manifest = JSON.parse(await fs.readFile(path.join(releaseDir, 'manifest.json'), 'utf8')) as ParserReleaseManifest
  })

  after(async () => {
    if (outRoot) await fs.rm(outRoot, { recursive: true, force: true })
  })

  it('lists a facade beside every script, one declarations file per variant, and parser.d.ts as the default', async () => {
    for (const variant of VARIANTS) {
      for (const form of FORMS) {
        const facade = manifest.files.find((file) => file.path === `${variant}.${form}.d.ts`)
        assert.deepEqual(facade && { variant: 'variant' in facade && facade.variant, kind: 'kind' in facade && facade.kind }, {
          variant,
          kind: 'types',
        })
      }
      const declarations = manifest.files.find((file) => file.path === `${variant}.types.d.ts`)
      assert.ok(declarations && 'kind' in declarations && declarations.kind === 'declarations', `${variant}.types.d.ts`)
    }
    const alias = manifest.files.find((file) => file.path === 'parser.d.ts')
    assert.ok(alias && 'alias' in alias && alias.alias === 'full.min.d.ts')
    assert.deepEqual(
      await fs.readFile(path.join(releaseDir, 'parser.d.ts')),
      await fs.readFile(path.join(releaseDir, 'full.min.d.ts')),
    )
  })

  it('compiles a strict browser host against every variant with library checks on', async () => {
    const hostDir = await fs.mkdtemp(path.join(os.tmpdir(), 'spw-parser-release-host-'))
    try {
      for (const file of await fs.readdir(releaseDir)) {
        if (file.endsWith('.d.ts')) await fs.copyFile(path.join(releaseDir, file), path.join(hostDir, file))
      }
      const host = path.join(hostDir, 'host.ts')
      await fs.writeFile(
        host,
        [
          "import { parse as parseDefault, SPW_PARSER_BUILD as defaultBuild } from './parser.js'",
          "import { parseExpression } from './full.debug.js'",
          "import * as lite from './lite.min.js'",
          "import { readLine, roles, highlightHtml, SPW_PARSER_BUILD, type SlotReading } from './reader.min.js'",
          "import { runSpw, formAt, createHotSession } from './workbench.min.js'",
          "const reading: SlotReading | null = readLine('~door[closed]{hinge}')",
          "const variant: 'reader' = SPW_PARSER_BUILD.variant",
          "const form: 'min' = defaultBuild.form",
          'void [parseDefault, parseExpression, lite, roles, highlightHtml, runSpw, formAt, createHotSession, reading, variant, form]',
          '',
        ].join('\n'),
      )
      const program = ts.createProgram([host], HOST_OPTIONS)
      const diagnostics = ts.getPreEmitDiagnostics(program)
      assert.equal(diagnostics.length, 0, diagnosticsText(diagnostics))
    } finally {
      await fs.rm(hostDir, { recursive: true, force: true })
    }
  })

  it('types exactly the values each script exports', async () => {
    for (const variant of VARIANTS) {
      const runtime = new Set(Object.keys(await import(pathToFileURL(path.join(releaseDir, `${variant}.min.js`)).href)))
      const typed = typedValueExports(path.join(releaseDir, `${variant}.min.d.ts`))
      assert.deepEqual(
        [...runtime].filter((name) => !typed.has(name)),
        [],
        `${variant}.min.js exports values its types leave out`,
      )
      assert.deepEqual(
        [...typed].filter((name) => !runtime.has(name)),
        [],
        `${variant}.min.d.ts types values its script does not export`,
      )
    }
  })

  it("states each script's own stamp as a literal type", async () => {
    for (const variant of VARIANTS) {
      for (const form of FORMS) {
        const facade = await fs.readFile(path.join(releaseDir, `${variant}.${form}.d.ts`), 'utf8')
        const typed = /SPW_PARSER_BUILD: Readonly<(\{.*\})>;/.exec(facade)
        assert.ok(typed, `${variant}.${form}.d.ts declares no stamp`)
        const bundle = (await import(pathToFileURL(path.join(releaseDir, `${variant}.${form}.js`)).href)) as {
          SPW_PARSER_BUILD: ParserBuildStamp
        }
        assert.deepEqual(JSON.parse(typed[1]), { ...bundle.SPW_PARSER_BUILD })
      }
    }
  })

  it("names every module for its release and variant and resolves the reader's seed through its slice", async () => {
    const reader = await fs.readFile(path.join(releaseDir, 'reader.types.d.ts'), 'utf8')
    const names = [...reader.matchAll(/^declare module "([^"]+)"/gm)].map((match) => match[1])
    const scheme = `${RELEASE_MODULE_SCHEME}${RELEASE}/reader/`
    assert.ok(names.length > 0)
    assert.ok(names.every((name) => name.startsWith(scheme)), 'a reader module outside its scheme')
    assert.ok(names.includes(`${scheme}spw-seed/src/reader`))
    assert.doesNotMatch(reader, /from "@spwashi\//)
  })

  it('lets one host carry the same variants from two cuts, each typed by its own cut', async () => {
    const hostPath = path.join(outRoot, 'two-cuts.ts')
    await fs.writeFile(
      hostPath,
      [
        `import { scan as scanA, SPW_PARSER_BUILD as a } from './${RELEASE}/lite.min.js'`,
        `import { scan as scanB, SPW_PARSER_BUILD as b } from './${SECOND}/lite.min.js'`,
        `import { parse as parseA } from './${RELEASE}/reader.min.js'`,
        `import { parse as parseB } from './${SECOND}/reader.min.js'`,
        `const first: '${RELEASE}' = a.release`,
        `const second: '${SECOND}' = b.release`,
        'export const both = [scanA, scanB, parseA, parseB, first, second]',
        '',
      ].join('\n'),
    )
    const program = ts.createProgram([hostPath], HOST_OPTIONS)
    const diagnostics = ts.getPreEmitDiagnostics(program)
    assert.equal(diagnostics.length, 0, diagnosticsText(diagnostics))
  })
})

describe('buildVariantTypes', () => {
  const declarations = new Map([
    ['spw-lsp/src/entry.d.ts', "import type { Shape } from '@spwashi/spw-seed';\nexport declare function read(): Shape;\n"],
    ['spw-seed/src/index.d.ts', "export type { Shape } from './shape';\nexport declare const everything: number;\n"],
    ['spw-seed/src/slice.d.ts', "export type { Shape } from './shape';\n"],
    ['spw-seed/src/shape.d.ts', 'export interface Shape {\n    kind: string;\n}\n'],
  ])

  it("follows a variant's alias, wraps each module once, and drops declare inside the ambient block", () => {
    const types = buildVariantTypes(declarations, {
      release: '2026.10.13',
      variant: 'reader',
      entryModule: "export * from './packages/spw-lsp/src/entry.ts';",
      alias: { '@spwashi/spw-seed': './packages/spw-seed/src/slice.ts' },
    })
    assert.deepEqual(types.modules, ['spw-lsp/src/entry.d.ts', 'spw-seed/src/shape.d.ts', 'spw-seed/src/slice.d.ts'])
    assert.equal(types.facadeExports, `export * from '${RELEASE_MODULE_SCHEME}2026.10.13/reader/spw-lsp/src/entry';`)
    assert.match(types.ambient, /declare module "spw-release:2026\.10\.13\/reader\/spw-lsp\/src\/entry" \{\n {2}import type \{ Shape \} from "spw-release:2026\.10\.13\/reader\/spw-seed\/src\/slice";\n {2}export function read\(\): Shape;/)
    assert.doesNotMatch(types.ambient, /export declare/)
  })

  it('without an alias, resolves a workspace name through the package index', () => {
    const types = buildVariantTypes(declarations, {
      release: '2026.10.13',
      variant: 'workbench',
      entryModule: "export * from './packages/spw-lsp/src/entry.ts';",
    })
    assert.ok(types.modules.includes('spw-seed/src/index.d.ts'))
    assert.ok(!types.modules.includes('spw-seed/src/slice.d.ts'))
  })

  it('refuses a declaration that needs node types or a missing module', () => {
    const withNode = new Map([['spw-x/src/a.d.ts', '/// <reference types="node" />\nexport declare const a: Buffer;\n']])
    assert.throws(
      () => buildVariantTypes(withNode, { release: '2026.10.13', variant: 'full', entryModule: "export * from './packages/spw-x/src/a.ts';" }),
      /types="node"/,
    )
    assert.throws(
      () => buildVariantTypes(declarations, { release: '2026.10.13', variant: 'full', entryModule: "export * from './packages/spw-x/src/gone.ts';" }),
      /no declaration emitted/,
    )
  })
})
