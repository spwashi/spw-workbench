/**
 * Types for the browser parser release — generated from the same entries a cut
 * bundles, never written by hand (parser-releases ~[typed_variants]).
 *
 * One declaration program covers every variant's sources. Each variant then
 * gets two files a consumer vendors beside its script:
 *
 *   <variant>.types.d.ts            every module the variant's entry reaches, each
 *                                   as an ambient `declare module "spw-release:<release>/<variant>/…"`
 *   <variant>.<form>.d.ts           the facade TypeScript finds beside <variant>.<form>.js:
 *                                   the entry's own exports and the SPW_PARSER_BUILD stamp
 *
 * Files stay flat, beside the scripts, because a release folder is served as a
 * flat list of files. Module names carry the release and the variant, so a host
 * that vendors two variants of one cut, or one variant of two cuts, declares no
 * module twice. A variant's workspace aliases
 * (the reader's seed slice) resolve its types the way they resolve its bundle.
 *
 * @see scripts/release/build-parser-release.ts — the cut these files join
 * @see scripts/release/build-js-dist.ts — the npm-shaped dist, which keeps a types/ folder
 */

import path from 'node:path'
import ts from 'typescript'

/** Workspace import names and the package source each resolves to, under packages/. */
export const WORKSPACE_DECLARATION_SOURCES = {
  '@spwashi/spw-seed': 'spw-seed/src/index.ts',
  '@spwashi/spw-seed/parser': 'spw-seed/src/parser.ts',
  '@spwashi/spw-seed/lite': 'spw-seed/src/lite.ts',
  '@spwashi/spw-seed/reader': 'spw-seed/src/reader.ts',
  '@spwashi/spw-runtime': 'spw-runtime/src/index.ts',
  '@spwashi/spw-runtime/pipeline': 'spw-runtime/src/pipeline.ts',
  '@spwashi/spw-runtime/substrate': 'spw-runtime/src/substrate.ts',
  '@spwashi/spw-runtime/resonance': 'spw-runtime/src/resonance.ts',
  '@spwashi/spw-runtime/node': 'spw-runtime/src/node.ts',
} as const satisfies Readonly<Record<string, string>>

/** Prefix of every ambient module name a release declares. */
export const RELEASE_MODULE_SCHEME = 'spw-release:'

/**
 * Emit declarations for the program rooted at `entries` (paths under rootDir),
 * in memory. Keys are posix paths relative to packages/, ending in .d.ts.
 */
export function emitWorkspaceDeclarations(rootDir: string, entries: readonly string[]): Map<string, string> {
  // tsconfig.json is solution-style (files: [], references only) and carries
  // no compilerOptions — the typecheck config extends the base with the
  // workspace paths map the declaration program needs to resolve @spwashi/*.
  const configPath = path.join(rootDir, 'tsconfig.typecheck.json')
  const configFile = ts.readConfigFile(configPath, ts.sys.readFile)
  if (configFile.error) throw new Error(formatDiagnostics(rootDir, [configFile.error]))

  const parsed = ts.parseJsonConfigFileContent(configFile.config, ts.sys, rootDir)
  const packagesDir = path.join(rootDir, 'packages')
  const outDir = path.join(rootDir, '.declarations')
  const program = ts.createProgram({
    rootNames: entries.map((entry) => path.join(rootDir, entry)),
    options: {
      ...parsed.options,
      declaration: true,
      emitDeclarationOnly: true,
      declarationMap: false,
      noEmit: false,
      rootDir: packagesDir,
      outDir,
      // Pin ambient types to this repo. Without this, tsc walks ancestor
      // node_modules and drags in unrelated ambients (bun-types broke the
      // build from two directories up).
      types: ['node'],
      typeRoots: [path.join(rootDir, 'node_modules/@types')],
    },
  })

  const preEmit = ts.getPreEmitDiagnostics(program)
  if (preEmit.length > 0) throw new Error(formatDiagnostics(rootDir, preEmit))

  const files = new Map<string, string>()
  const result = program.emit(undefined, (fileName, text) => {
    files.set(toPosix(path.relative(outDir, fileName)), text)
  })
  if (result.emitSkipped) throw new Error(formatDiagnostics(rootDir, result.diagnostics))
  return new Map([...files].sort(([a], [b]) => a.localeCompare(b)))
}

/** The .d.ts path (relative to packages/) for a source path written under rootDir or packages/. */
export function declarationPathFor(source: string): string {
  const underPackages = source.startsWith('packages/') ? source.slice('packages/'.length) : source
  return underPackages.replace(/\.tsx?$/, '.d.ts')
}

export interface VariantTypesInput {
  /** The cut's name (YYYY.MM.DD, -pre.N or -patch.N); two cuts of one variant must not share module names. */
  release: string
  variant: string
  /** Entry sources the variant bundles, as written in its entry module (./packages/…/x.ts). */
  entryModule: string
  /** The variant's own workspace substitutions, name to ./packages/… source. */
  alias?: Readonly<Record<string, string>>
}

export interface VariantTypes {
  /** The ambient module file, `<variant>.types.d.ts`. */
  ambient: string
  /** The facade body without the stamp: the entry's exports, pointed at the ambient modules. */
  facadeExports: string
  /** Declaration files the variant reaches, relative to packages/. */
  modules: string[]
}

/**
 * Wrap the modules one variant reaches into a single ambient declaration file,
 * resolving workspace names through the variant's aliases.
 */
export function buildVariantTypes(declarations: ReadonlyMap<string, string>, input: VariantTypesInput): VariantTypes {
  const aliases = variantAliases(input.alias)
  const moduleName = (declarationPath: string): string =>
    `${RELEASE_MODULE_SCHEME}${input.release}/${input.variant}/${declarationPath.replace(/\.d\.ts$/, '')}`

  const resolve = (fromPath: string, specifier: string): string | null => {
    if (specifier.startsWith('.')) {
      const joined = path.posix.normalize(path.posix.join(path.posix.dirname(fromPath), specifier))
      const candidates = [`${joined}.d.ts`, `${joined}/index.d.ts`, joined.replace(/\.js$/, '.d.ts')]
      const found = candidates.find((candidate) => declarations.has(candidate))
      if (!found) throw new Error(`${fromPath}: no declaration for ${specifier}`)
      return found
    }
    return aliases.get(specifier) ?? null
  }

  const entries = [...input.entryModule.matchAll(/from\s+'\.\/packages\/([^']+)'/g)].map((match) =>
    declarationPathFor(match[1]),
  )
  const reached: string[] = []
  const blocks: string[] = []
  const queue = [...entries]
  const seen = new Set<string>()
  while (queue.length > 0) {
    const current = queue.shift()!
    if (seen.has(current)) continue
    seen.add(current)
    const text = declarations.get(current)
    if (text === undefined) throw new Error(`${input.variant}: no declaration emitted for ${current}`)
    reached.push(current)
    const { body, references } = ambientBody(current, text, (specifier) => {
      const target = resolve(current, specifier)
      if (target === null) return null
      queue.push(target)
      return moduleName(target)
    })
    blocks.push(`declare module "${moduleName(current)}" {\n${indent(body)}}\n`)
    if (references.length) {
      throw new Error(`${current}: declaration references ${references.join(', ')}; a browser host has none of them`)
    }
  }

  const facadeExports = input.entryModule.replace(/'\.\/packages\/([^']+)'/g, (_whole, source: string) => {
    return `'${moduleName(declarationPathFor(source))}'`
  })

  const order = [...reached].sort((a, b) => a.localeCompare(b))
  const ordered = order.map((name) => blocks[reached.indexOf(name)])
  return { ambient: ordered.join('\n'), facadeExports, modules: order }
}

/** Workspace names for one variant: the shared table, then the variant's own substitutions. */
function variantAliases(alias?: Readonly<Record<string, string>>): Map<string, string> {
  const resolved = new Map<string, string>()
  for (const [name, source] of Object.entries(WORKSPACE_DECLARATION_SOURCES)) {
    resolved.set(name, declarationPathFor(source))
  }
  for (const [name, source] of Object.entries(alias ?? {})) {
    resolved.set(name, declarationPathFor(source.replace(/^\.\//, '')))
  }
  return resolved
}

/**
 * One declaration file as the body of an ambient module: `declare` modifiers
 * dropped (an ambient context already is one) and every module specifier
 * renamed. A specifier `rename` returns null for stays as written.
 */
function ambientBody(
  fileName: string,
  text: string,
  rename: (specifier: string) => string | null,
): { body: string; references: string[] } {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const references = [
    ...source.typeReferenceDirectives.map((ref) => `types="${ref.fileName}"`),
    ...source.referencedFiles.map((ref) => `path="${ref.fileName}"`),
    ...source.libReferenceDirectives.map((ref) => `lib="${ref.fileName}"`),
  ].filter((ref) => ref !== 'lib="es2022"')

  const renamed = (literal: ts.Expression): ts.StringLiteral | null => {
    if (!ts.isStringLiteral(literal)) return null
    const next = rename(literal.text)
    return next === null ? null : ts.factory.createStringLiteral(next)
  }

  const transformer: ts.TransformerFactory<ts.SourceFile> = (context) => {
    const visit = (node: ts.Node): ts.Node => {
      if (ts.isImportDeclaration(node)) {
        const specifier = renamed(node.moduleSpecifier)
        if (specifier) {
          return ts.factory.updateImportDeclaration(node, node.modifiers, node.importClause, specifier, node.attributes)
        }
        return node
      }
      if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
        const specifier = renamed(node.moduleSpecifier)
        if (specifier) {
          return ts.factory.updateExportDeclaration(
            node,
            node.modifiers,
            node.isTypeOnly,
            node.exportClause,
            specifier,
            node.attributes,
          )
        }
        return node
      }
      if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
        const specifier = renamed(node.argument.literal)
        if (specifier) {
          return ts.factory.updateImportTypeNode(
            node,
            ts.factory.createLiteralTypeNode(specifier),
            node.attributes,
            node.qualifier,
            node.typeArguments ? ts.visitNodes(node.typeArguments, visit, ts.isTypeNode) : undefined,
            node.isTypeOf,
          )
        }
      }
      return ts.visitEachChild(node, visit, context)
    }
    return (file) => {
      const statements = file.statements.map((statement) => {
        const visited = visit(statement) as ts.Statement
        return withoutDeclare(visited)
      })
      return ts.factory.updateSourceFile(file, statements)
    }
  }

  const [transformed] = ts.transform(source, [transformer]).transformed
  const printer = ts.createPrinter({ newLine: ts.NewLineKind.LineFeed, removeComments: false })
  const body = transformed.statements.map((statement) => printer.printNode(ts.EmitHint.Unspecified, statement, transformed))
  return { body: body.length ? `${body.join('\n')}\n` : '', references }
}

/** A top-level statement without its `declare` modifier. */
function withoutDeclare(statement: ts.Statement): ts.Statement {
  if (!ts.canHaveModifiers(statement)) return statement
  const modifiers = ts.getModifiers(statement)
  if (!modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.DeclareKeyword)) return statement
  return ts.factory.replaceModifiers(
    statement,
    modifiers.filter((modifier) => modifier.kind !== ts.SyntaxKind.DeclareKeyword),
  ) as ts.Statement
}

function indent(text: string): string {
  return text
    .split('\n')
    .map((line) => (line.length ? `  ${line}` : line))
    .join('\n')
}

function toPosix(relativePath: string): string {
  return relativePath.split(path.sep).join('/')
}

function formatDiagnostics(rootDir: string, diagnostics: readonly ts.Diagnostic[]): string {
  return ts.formatDiagnosticsWithColorAndContext(diagnostics, {
    getCurrentDirectory: () => rootDir,
    getCanonicalFileName: (fileName) => fileName,
    getNewLine: () => '\n',
  })
}
