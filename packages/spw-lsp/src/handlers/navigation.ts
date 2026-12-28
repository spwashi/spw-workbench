/**
 * Navigation Handlers — definition, document links, references, rename
 *
 * Cross-file navigation: go-to-definition, reference finding,
 * document links, and workspace-wide rename.
 */

import path from 'node:path'
import { extractFileFacts, offsetToPosition, type FileAliasFact, type FileFactsIR } from '@spwashi/spw-seed'
import { selectPathRefs, findPathRefAtPosition, type SpwSelectorHit } from '../spw-selector'
import { anchorLineReader, type AnchorLineReader } from '../anchor-lines'
import type {
    LspLocation, LspRange, LspTextEdit, LspPosition,
    LspPrepareRenameResult, LspWorkspaceEdit,
    DefinitionParams, DocumentParams, ReferencesParams, RenameParams,
    HandlerDeps,
} from '../types'
import { escapeRegex, fragmentOf, splitAnchor, stripAnchor } from '../helpers'
import { commitRefLinks } from './commit-refs'
import { markAt, markRenameEdits, offsetOf } from './mark-rename'
import { proseHandleAt, proseHandles } from './prose-handles'
import { sourceTokens } from './wonder'

function referenceSearchNeedles(hit: { kind: string; root?: string; target: string }, targetPath: string): string[] {
    const needles = new Set<string>()
    const cleanTarget = stripAnchor(hit.target).replace(/[\\/]+$/, '')
    const requestedBase = path.basename(cleanTarget)
    const resolvedBase = path.basename(targetPath)

    if (hit.target) needles.add(hit.target)
    if (requestedBase) needles.add(requestedBase)
    if (resolvedBase) needles.add(resolvedBase)
    if (/^index\./i.test(resolvedBase)) {
        const parentName = path.basename(path.dirname(targetPath))
        if (parentName) needles.add(parentName)
    }
    if (hit.kind === 'rootRef' && hit.root) {
        needles.add(`@${hit.root}/`)
    }

    return [...needles].filter(Boolean)
}

/**
 * The file a resolved reference lands in. `resolveReferencePath` re-attaches
 * the target's `#fragment` to the path it resolves, but the fragment addresses
 * a node inside the file — the filesystem and the URI want the file alone.
 *
 * Only the exact suffix the target carried is removed, so a `#` elsewhere in
 * the resolved path (a `c#` directory above the citing file, say) survives
 * where a first-`#` split would truncate it.
 */
function fileOf(resolved: string, target: string): string {
    const { hash } = splitAnchor(target)
    if (!hash) return resolved
    return resolved.endsWith(hash) ? resolved.slice(0, resolved.length - hash.length) : resolved
}

/** The whole file, when a reference names no finer address. */
const FILE_START: LspRange = {
    start: { line: 0, character: 0 },
    end: { line: 0, character: 0 },
}

/**
 * Read the `#fragment` of a reference as a deixis anchor inside the target
 * surface and return the line it marks.
 *
 * A fragment addresses a node, not a file, so `~"spec.spw#registry"` should
 * land on the registry rather than the top of the page. The line comes from
 * the server's anchor index (see anchor-lines.ts); go to definition parses
 * only when the index cannot settle the name, and a link listing never
 * parses. Falls back to the file start whenever the
 * anchor is missing or the file cannot be read — a stale fragment should
 * still navigate somewhere useful.
 */
async function fragmentRange(anchorLine: AnchorLineReader, targetPath: string, fragment: string): Promise<LspRange> {
    const line = await anchorLine(targetPath, fragment)
    if (line === null) return FILE_START
    return {
        start: { line, character: 0 },
        end: { line, character: 0 },
    }
}

/**
 * The file (or folder) a citation lands in, resolved as its document link
 * resolves it. A handle named in prose lands where its declaration does.
 */
export async function citationTarget(
    hit: SpwSelectorHit,
    source: string,
    docPath: string,
    deps: HandlerDeps,
): Promise<string | null> {
    const resolved = await deps.resolveReferencePath(hit, source, docPath, { allowDirectory: true })
    return resolved ? fileOf(resolved, hit.target) : null
}

/** Where following a citation lands: its file, and the line its `#fragment` marks when it names one. */
interface Landing {
    targetPath: string
    anchored: LspRange | null
}

async function landingOf(
    hit: SpwSelectorHit,
    source: string,
    docPath: string,
    deps: HandlerDeps,
    anchorLine: AnchorLineReader,
): Promise<Landing | null> {
    const targetPath = await citationTarget(hit, source, docPath, deps)
    if (!targetPath) return null
    const fragment = fragmentOf(hit.target)
    return { targetPath, anchored: fragment ? await fragmentRange(anchorLine, targetPath, fragment) : null }
}

interface BareAliasReference {
    alias: FileAliasFact
    range: LspRange
    syntheticHit: SpwSelectorHit
}

function fileFactsFor(source: string, doc: { fileFacts?: FileFactsIR | null; parseResult?: unknown } | null | undefined): FileFactsIR {
    if (doc?.fileFacts) return doc.fileFacts
    return extractFileFacts(source, { parseResult: (doc?.parseResult as any) ?? undefined })
}

/**
 * File-scoped bare `@alias` references in Spw code (e.g. `@site` where the
 * file declared `@site: ~"../site.spw#sec"`). Excludes declaration keys,
 * `@root/path`, and `@root#anchor` (already handled by `selectPathRefs`).
 */
function bareAliasReferences(
    source: string,
    doc: { fileFacts?: FileFactsIR | null; parseResult?: unknown } | null | undefined,
): BareAliasReference[] {
    if (!source.includes('@')) return []
    const facts = fileFactsFor(source, doc)
    if (facts.aliases.length === 0) return []

    const aliasByName = new Map<string, FileAliasFact>()
    for (const alias of facts.aliases) {
        if (!aliasByName.has(alias.name)) aliasByName.set(alias.name, alias)
    }

    const out: BareAliasReference[] = []
    for (const ref of facts.references) {
        if (ref.isDeclaration || ref.raw.includes('/') || ref.raw.includes('#')) continue
        const alias = aliasByName.get(ref.raw)
        if (!alias) continue
        const range: LspRange = {
            start: { line: ref.span.start.line - 1, character: ref.span.start.column - 1 },
            end: { line: ref.span.end.line - 1, character: ref.span.end.column - 1 },
        }
        out.push({
            alias,
            range,
            syntheticHit: {
                kind: 'pathRef',
                raw: `~"${alias.rawTarget}"`,
                target: alias.rawTarget,
                span: {
                    startOffset: ref.span.start.offset,
                    endOffset: ref.span.end.offset,
                    startLine: range.start.line,
                    startCharacter: range.start.character,
                    endLine: range.end.line,
                    endCharacter: range.end.character,
                },
            },
        })
    }
    return out
}

function bareAliasAt(
    source: string,
    position: LspPosition,
    doc: { fileFacts?: FileFactsIR | null; parseResult?: unknown } | null | undefined,
): BareAliasReference | null {
    for (const ref of bareAliasReferences(source, doc)) {
        const { start, end } = ref.range
        if (position.line < start.line || position.line > end.line) continue
        if (position.line === start.line && position.character < start.character) continue
        if (position.line === end.line && position.character >= end.character) continue
        return ref
    }
    return null
}

// ── Definition ──────────────────────────────────────────────────

export async function definition(params: DefinitionParams, deps: HandlerDeps): Promise<LspLocation[] | null> {
    const uri = params?.textDocument?.uri
    const position = params?.position as LspPosition | undefined
    if (!uri || !position) return null

    const source = await deps.getDocumentText(uri)
    if (source === null) return null
    const docPath = deps.pathFromUri(uri)
    if (!docPath) return null

    const doc = deps.serverIndex.getDocument(uri)
    const hits = doc?.selectorHits ?? selectPathRefs(source)
    // A citation under the caret, else a declared handle named in a string,
    // which goes where its declaration's citation goes.
    const hit = findPathRefAtPosition(hits, position.line, position.character)
        ?? proseHandleAt(source, position, () => hits, () => sourceTokens(source, uri, deps))?.declaration.hit
    if (hit) {
        const landing = await landingOf(hit, source, docPath, deps, anchorLineReader(deps))
        if (!landing) return null
        return [{ uri: deps.uriFromPath(landing.targetPath), range: landing.anchored ?? FILE_START }]
    }

    // Bare `@alias` in Spw code: land on its declared target (and `#fragment`),
    // falling back to the local `@alias: ~"..."` declaration line if unresolved.
    const bareAlias = bareAliasAt(source, position, doc)
    if (!bareAlias) return null
    const landing = await landingOf(bareAlias.syntheticHit, source, docPath, deps, anchorLineReader(deps))
    if (landing) {
        return [{ uri: deps.uriFromPath(landing.targetPath), range: landing.anchored ?? FILE_START }]
    }
    const declLine = Math.max(0, bareAlias.alias.line - 1)
    return [{ uri, range: { start: { line: declLine, character: 0 }, end: { line: declLine, character: 0 } } }]
}

// ── Document Links ──────────────────────────────────────────────

export async function documentLinks(
    params: DocumentParams,
    deps: HandlerDeps,
): Promise<Array<{ range: LspRange; target: string; tooltip?: string }>> {
    const uri = params?.textDocument?.uri
    if (!uri) return []

    const source = await deps.getDocumentText(uri)
    if (source === null) return []
    const docPath = deps.pathFromUri(uri)
    if (!docPath) return []

    const doc = deps.serverIndex.getDocument(uri)
    const hits = doc?.selectorHits ?? selectPathRefs(source)
    const links: Array<{ range: LspRange; target: string ; tooltip?: string }> = []
    // One reader per request: refs that share a target share its lookup.
    // Index only: a listing runs on every edit and must not parse its targets.
    const anchorLine = anchorLineReader(deps, { parse: false })

    // A fragment rides along as `#L<n>` (1-based), the line address editors
    // honour when opening a link target; the raw `#anchor` means nothing to
    // them, so it never reaches the URI. Memoized per hit: every handle named
    // in prose follows its declaration's hit, which the loop already resolved.
    const linkTargets = new Map<SpwSelectorHit, Promise<string | null>>()
    const linkTargetOf = (hit: SpwSelectorHit): Promise<string | null> => {
        let target = linkTargets.get(hit)
        if (!target) {
            target = landingOf(hit, source, docPath, deps, anchorLine).then((landing) => {
                if (!landing) return null
                const { targetPath, anchored } = landing
                const suffix = anchored && anchored.start.line > 0 ? `#L${anchored.start.line + 1}` : ''
                return `${deps.uriFromPath(targetPath)}${suffix}`
            })
            linkTargets.set(hit, target)
        }
        return target
    }

    for (const hit of hits) {
        const target = await linkTargetOf(hit)
        if (!target) continue
        links.push({
            range: {
                start: { line: hit.span.startLine, character: hit.span.startCharacter },
                end: { line: hit.span.endLine, character: hit.span.endCharacter },
            },
            target,
        })
    }

    // Handles the file declares, named inside its strings, link where their
    // declaration links. An undeclared one is prose and gets nothing.
    for (const handle of proseHandles(source, hits, () => sourceTokens(source, uri, deps))) {
        const target = await linkTargetOf(handle.declaration.hit)
        if (!target) continue
        links.push({
            range: handle.range,
            target,
            tooltip: `@${handle.name}, declared on line ${handle.declaration.line + 1}`,
        })
    }

    // Bare `@alias` references in Spw code link where their declaration links.
    const linkedSpans = new Set(
        links.map((l) => `${l.range.start.line}:${l.range.start.character}:${l.range.end.line}:${l.range.end.character}`),
    )
    for (const bare of bareAliasReferences(source, doc)) {
        const key = `${bare.range.start.line}:${bare.range.start.character}:${bare.range.end.line}:${bare.range.end.character}`
        if (linkedSpans.has(key)) continue
        const target = await linkTargetOf(bare.syntheticHit)
        if (!target) continue
        linkedSpans.add(key)
        links.push({
            range: bare.range,
            target,
            tooltip: `@${bare.alias.name}, declared on line ${bare.alias.line}`,
        })
    }

    // Git hashes the repository confirms open the commit they name.
    links.push(...await commitRefLinks(source, docPath, deps.workspaceRoot))

    return links
}

// ── References ──────────────────────────────────────────────────

export async function references(params: ReferencesParams, deps: HandlerDeps): Promise<LspLocation[]> {
    const uri = params?.textDocument?.uri
    const pos = params?.position as LspPosition | undefined
    if (!uri || !pos) return []

    const source = await deps.getDocumentText(uri)
    if (source === null) return []

    const line = source.split('\n')[pos.line] ?? ''

    // 1. Path reference
    const docPath = deps.pathFromUri(uri)
    if (docPath) {
        const doc = deps.serverIndex.getDocument(uri)
        const hits = doc?.selectorHits ?? selectPathRefs(source)
        const hit = findPathRefAtPosition(hits, pos.line, pos.character)
        if (hit) {
            const resolved = await deps.resolveReferencePath(hit, source, docPath, { allowDirectory: true })
            if (resolved) {
                // References are file-level: citations into any node of the
                // same file count. Each side drops only its own fragment.
                const targetPath = fileOf(resolved, hit.target)
                const files = await deps.getWorkspaceSpwFiles()
                const basenameNeedle = path.basename(targetPath)
                const needles = referenceSearchNeedles(hit, targetPath)
                const currentHit: LspLocation = {
                    uri,
                    range: {
                        start: { line: hit.span.startLine, character: hit.span.startCharacter },
                        end: { line: hit.span.endLine, character: hit.span.endCharacter },
                    },
                }

                const perFile = await deps.mapWithConcurrency(files, 16, async (filePath: string) => {
                    const fileUri = deps.uriFromPath(filePath)
                    const cachedDoc = deps.serverIndex.getDocument(fileUri)
                    const fileText = cachedDoc ? cachedDoc.text : await deps.getDocumentText(fileUri)
                    if (fileText === null) return [] as LspLocation[]
                    if (!needles.some((needle) => fileText.includes(needle))) return [] as LspLocation[]

                    // An open buffer's hits, else the scan's memo for this text, else a parse.
                    const fileHits = cachedDoc?.selectorHits
                        ?? deps.serverIndex.citationsFor?.(filePath, fileText)
                        ?? selectPathRefs(fileText)
                    const candidateHits = fileHits.filter((candidate) =>
                        needles.some((needle) => candidate.raw.includes(needle) || candidate.target.includes(needle))
                    )
                    if (candidateHits.length === 0 && !fileText.includes(basenameNeedle)) {
                        return [] as LspLocation[]
                    }

                    const matches: LspLocation[] = []
                    for (const candidate of candidateHits) {
                        const candidateResolved = await deps.resolveReferencePath(candidate, fileText, filePath, { allowDirectory: true })
                        if (!candidateResolved) continue
                        if (fileOf(candidateResolved, candidate.target) !== targetPath) continue
                        matches.push({
                            uri: fileUri,
                            range: {
                                start: { line: candidate.span.startLine, character: candidate.span.startCharacter },
                                end: { line: candidate.span.endLine, character: candidate.span.endCharacter },
                            },
                        })
                    }
                    return matches
                })

                const seen = new Set<string>()
                return [currentHit, ...perFile.flat()].filter((location) => {
                    const key = `${location.uri}:${location.range.start.line}:${location.range.start.character}`
                    if (seen.has(key)) return false
                    seen.add(key)
                    return true
                })
            }
        }
    }

    // 2. Annotation reference
    const annotRe = /#(!|:|>)?([a-zA-Z_][a-zA-Z0-9_]*)/g
    let annotMatch: RegExpExecArray | null
    while ((annotMatch = annotRe.exec(line)) !== null) {
        const start = annotMatch.index
        const end = start + annotMatch[0].length
        if (pos.character < start || pos.character >= end) continue

        const name = annotMatch[2]
        const entries = deps.serverIndex.lookupAnnotation(name)
        return entries.map(entry => ({
            uri: deps.uriFromPath(entry.file),
            range: {
                start: { line: entry.line, character: 0 },
                end: { line: entry.line, character: 0 },
            },
        }))
    }

    // 3. Selector name
    const selRe = /\b([a-z][a-z0-9]*(?:_[a-z][a-z0-9]*)+)\b/g
    let selMatch: RegExpExecArray | null
    while ((selMatch = selRe.exec(line)) !== null) {
        const start = selMatch.index
        const end = start + selMatch[0].length
        if (pos.character < start || pos.character >= end) continue

        const def = deps.serverIndex.getSelectorDef(selMatch[1])
        if (!def) continue
        return [{
            uri: deps.uriFromPath(def.file),
            range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
        }]
    }

    return []
}

// ── Rename ──────────────────────────────────────────────────────

export async function prepareRename(
    params: DefinitionParams,
    deps: HandlerDeps,
): Promise<LspPrepareRenameResult | null> {
    const uri = params?.textDocument?.uri
    const pos = params?.position as LspPosition | undefined
    if (!uri || !pos) return null

    const source = await deps.getDocumentText(uri)
    if (source === null) return null

    const line = source.split('\n')[pos.line] ?? ''

    // 1. A mark (#tag, #>anchor, #:lens, #!focus, ~#annotation), read from tokens so a name in a string is not one
    const mark = markAt(source, offsetOf(source, pos.line, pos.character))
    if (mark) {
        return {
            range: { start: offsetToPosition(source, mark.start), end: offsetToPosition(source, mark.end) },
            placeholder: mark.name,
        }
    }

    // 2. @root reference
    const rootRe = /@([a-zA-Z_][a-zA-Z0-9_]*)/g
    let rootMatch: RegExpExecArray | null
    while ((rootMatch = rootRe.exec(line)) !== null) {
        const nameStart = rootMatch.index + 1
        const nameEnd = nameStart + rootMatch[1].length
        if (pos.character < rootMatch.index || pos.character >= nameEnd) continue

        return {
            range: {
                start: { line: pos.line, character: nameStart },
                end: { line: pos.line, character: nameEnd },
            },
            placeholder: rootMatch[1],
        }
    }

    // 3. Frame name
    const frameRe = /\^(?:\[(['"])([^"']+)\1\]|(['"])([^"']+)\3)/g
    let frameMatch: RegExpExecArray | null
    while ((frameMatch = frameRe.exec(line)) !== null) {
        const name = frameMatch[2] || frameMatch[4]
        if (!name) continue
        const nameInLine = frameMatch[0]
        const fullStart = frameMatch.index
        const fullEnd = fullStart + nameInLine.length
        if (pos.character < fullStart || pos.character >= fullEnd) continue

        const nameOffset = nameInLine.indexOf(name)
        const nameStart = fullStart + nameOffset
        const nameEnd = nameStart + name.length

        return {
            range: {
                start: { line: pos.line, character: nameStart },
                end: { line: pos.line, character: nameEnd },
            },
            placeholder: name,
        }
    }

    return null
}

export async function rename(params: RenameParams, deps: HandlerDeps): Promise<LspWorkspaceEdit | null> {
    const uri = params?.textDocument?.uri
    const pos = params?.position as LspPosition | undefined
    const newName = params?.newName as string | undefined
    if (!uri || !pos || !newName) return null

    const source = await deps.getDocumentText(uri)
    if (source === null) return null

    const line = source.split('\n')[pos.line] ?? ''
    const changes: Record<string, LspTextEdit[]> = {}

    function addEdit(editUri: string, range: LspRange, text: string): void {
        if (!changes[editUri]) changes[editUri] = []
        changes[editUri].push({ range, newText: text })
    }

    // 1. A mark: only marks of the same kind and name, never prose; an anchor re-aims the citations that reach its file
    const mark = markAt(source, offsetOf(source, pos.line, pos.character))
    if (mark) return { changes: await markRenameEdits(mark, newName, uri, deps) }

    // 2. @root rename
    const rootRe = /@([a-zA-Z_][a-zA-Z0-9_]*)/g
    let rootMatch: RegExpExecArray | null
    while ((rootMatch = rootRe.exec(line)) !== null) {
        const nameStart = rootMatch.index + 1
        const nameEnd = nameStart + rootMatch[1].length
        if (pos.character < rootMatch.index || pos.character >= nameEnd) continue

        const oldRoot = rootMatch[1]
        const files = await deps.getWorkspaceSpwFiles()
        const rootPattern = new RegExp(`@${escapeRegex(oldRoot)}\\b`, 'g')

        await deps.mapWithConcurrency(files, 16, async (filePath: string) => {
            const fileUri = deps.uriFromPath(filePath)
            const fileText = await deps.getDocumentText(fileUri)
            if (fileText === null || !fileText.includes(`@${oldRoot}`)) return

            const fileLines = fileText.split('\n')
            for (let lineNo = 0; lineNo < fileLines.length; lineNo++) {
                let m: RegExpExecArray | null
                rootPattern.lastIndex = 0
                while ((m = rootPattern.exec(fileLines[lineNo])) !== null) {
                    addEdit(fileUri, {
                        start: { line: lineNo, character: m.index + 1 },
                        end: { line: lineNo, character: m.index + 1 + oldRoot.length },
                    }, newName)
                }
            }
        })

        return { changes }
    }

    // 3. Frame name rename
    const frameRe = /\^(?:\[(['"])([^"']+)\1\]|(['"])([^"']+)\3)/g
    let frameMatch: RegExpExecArray | null
    while ((frameMatch = frameRe.exec(line)) !== null) {
        const name = frameMatch[2] || frameMatch[4]
        if (!name) continue
        const fullStart = frameMatch.index
        const fullEnd = fullStart + frameMatch[0].length
        if (pos.character < fullStart || pos.character >= fullEnd) continue

        const oldName = name
        const files = await deps.getWorkspaceSpwFiles()
        const framePattern = new RegExp(
            `\\^(?:\\[(['"])${escapeRegex(oldName)}\\1\\]|(['"])${escapeRegex(oldName)}\\2)`,
            'g',
        )

        await deps.mapWithConcurrency(files, 16, async (filePath: string) => {
            const fileUri = deps.uriFromPath(filePath)
            const fileText = await deps.getDocumentText(fileUri)
            if (fileText === null || !fileText.includes(oldName)) return

            const fileLines = fileText.split('\n')
            for (let lineNo = 0; lineNo < fileLines.length; lineNo++) {
                let m: RegExpExecArray | null
                framePattern.lastIndex = 0
                while ((m = framePattern.exec(fileLines[lineNo])) !== null) {
                    const nameOffset = m[0].indexOf(oldName)
                    const editStart = m.index + nameOffset
                    addEdit(fileUri, {
                        start: { line: lineNo, character: editStart },
                        end: { line: lineNo, character: editStart + oldName.length },
                    }, newName)
                }
            }
        })

        return { changes }
    }

    return null
}
