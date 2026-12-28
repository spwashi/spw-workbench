#!/usr/bin/env tsx
/**
 * Spw LSP Server — stdio transport
 *
 * Thin server shell: state management, dependency construction, and
 * request dispatch. All capability logic lives in handler clusters:
 *   handlers/analysis.ts  — diagnostics + folding
 *   handlers/display.ts   — hover, symbols, code-lens, inlay-hints
 *   handlers/editing.ts   — completion, formatting
 *   handlers/navigation.ts — definition, links, references, rename
 */

import path from 'node:path'
import { detectVcs } from '@spwashi/spw-runtime/node'
import { selectPathRefs, type SpwSelectorHit } from './spw-selector'
import { ServerIndex } from './server-index'

// ── Types ───────────────────────────────────────────────────────
import type {
  SpwConfig, RootMap, JsonRpcRequest, JsonRpcResponse, HandlerDeps,
} from './types'
import { DEFAULT_CONFIG } from './types'
import { ServerContext } from './context'

// ── Handler Clusters ────────────────────────────────────────────
import { publishDiagnostics as _publishDiagnostics, foldingRanges as _foldingRanges } from './handlers/analysis'
import { hover as _hover, documentSymbols as _documentSymbols, workspaceSymbols as _workspaceSymbols, codeLens as _codeLens, inlayHints as _inlayHints, documentHighlight as _documentHighlight } from './handlers/display'
import { completion as _completion, formatting as _formatting, rangeFormatting as _rangeFormatting, codeAction as _codeAction } from './handlers/editing'
import { definition as _definition, documentLinks as _documentLinks, references as _references, prepareRename as _prepareRename, rename as _rename } from './handlers/navigation'
import { semanticTokens as _semanticTokens, SEMANTIC_TOKENS_LEGEND } from './handlers/semantic-tokens'
import { isClientReply, watchedFilesRegistration } from './watched-files'
import {
  workspaceManifestV1 as _workspaceManifestV1,
  workspaceTemperature as _workspaceTemperature,
} from './handlers/workspace'
import {
  buildRichCacheReflection as _buildRichCacheReflection,
  commandToCacheAction,
  executeCacheAction as _executeCacheAction,
  LSP_CACHE_COMMANDS,
} from './handlers/cache-actions'
import {
  buildReferenceGraph as _buildReferenceGraph,
  invalidateReferenceGraph,
} from './handlers/reference-graph'
import { handleSpwProbe } from './handlers/spw-probes'
import {
  SPW_WORKSPACE_MANIFEST_METHOD_V1,
  SPW_WORKSPACE_MANIFEST_SCHEMA_VERSION,
  SPW_WORKSPACE_MANIFEST_SURFACE,
} from './workspace-protocol'
import { discoverWorkspaceConsumerPath } from './workspace-authority'

// ── Helpers (extracted) ─────────────────────────────────────────
import {
  pathFromUri, uriFromPath,
  parseWorkspaceRoot as _parseWorkspaceRoot,
  loadConfig as _loadConfig,
  defaultRoots as _defaultRoots, mergeRoots as _mergeRoots,
  resolveReferencePath as _resolveReferencePath,
  getWorkspaceSpwFiles as _getWorkspaceSpwFiles,
  mapWithConcurrency,
  suggestNearbyReference as _suggestNearbyReference,
  getDocumentText as _getDocumentText,
} from './helpers'

// ── Server state (via context) ──────────────────────────────────

const ctx = new ServerContext(process.cwd())

let WORKSPACE_ROOT = ctx.workspaceRoot
let SHUTDOWN = ctx.shutdown
let incoming = Buffer.alloc(0)
/** The capabilities the client declared at initialize; read once more at initialized. */
let clientCapabilities: unknown = null
let serverIndex: ServerIndex
let CONFIG: Required<SpwConfig> = ctx.config

const DIAGNOSTIC_DEBOUNCE = ctx.diagnosticDebounce
const DIAGNOSTIC_DELAY_MS = ctx.diagnosticDelayMs
let workspaceFilesCache = ctx.workspaceFilesCache

let observableState = ctx.observableState
let observableStateLoadedAt = ctx.observableStateLoadedAt

async function loadObservableState(): Promise<Record<string, any>> {
  const result = await ctx.loadObservableState()
  observableState = ctx.observableState
  observableStateLoadedAt = ctx.observableStateLoadedAt
  return result
}

function trialRunSpw(source: string, uri: string) {
  return ctx.trialRunSpw(source, uri)
}

function log(message: string): void { ctx.log(message) }
function sendResult(id: number | string | null, result: any): void { ctx.sendResult(id, result) }
function sendError(id: number | string | null, code: number, message: string, data?: any): void { ctx.sendError(id, code, message, data) }
function sendNotification(method: string, params: any): void { ctx.sendNotification(method, params) }

let indexRevision = 0
function publishIndexUpdated(reason: 'scan' | 'save' | 'watched-files'): void {
  indexRevision += 1
  sendNotification('spw/indexUpdated', { revision: indexRevision, reason })
}

/** Ask for fresh lenses, when the client said at initialize that it takes the request. */
function refreshCodeLenses(): void {
  const workspace = (clientCapabilities as { workspace?: { codeLens?: { refreshSupport?: unknown } } } | null)?.workspace
  if (workspace?.codeLens?.refreshSupport === true) ctx.sendRequest('workspace/codeLens/refresh', undefined)
}

function documentVersion(value: unknown): number | null {
  return typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= -2_147_483_648 &&
    value <= 2_147_483_647
    ? value
    : null
}

// ── Thin wrappers (close over module-level state) ───────────────

function parseWorkspaceRoot(params: any): string {
  return _parseWorkspaceRoot(params, WORKSPACE_ROOT)
}

async function loadConfig(root: string, initOptions?: any) {
  return _loadConfig(root, initOptions, ctx)
}

function defaultRoots(fileDir: string) {
  return _defaultRoots(fileDir, WORKSPACE_ROOT, serverIndex)
}

function mergeRoots(source: string, fileDir: string) {
  return _mergeRoots(source, fileDir, WORKSPACE_ROOT, CONFIG, serverIndex)
}

async function resolveReferencePath(
  hit: SpwSelectorHit, source: string, docPath: string,
  options?: { allowDirectory?: boolean },
) {
  return _resolveReferencePath(hit, source, docPath, WORKSPACE_ROOT, CONFIG, serverIndex, options)
}

async function getWorkspaceSpwFiles() {
  ctx.workspaceRoot = WORKSPACE_ROOT
  ctx.config = CONFIG
  const result = await _getWorkspaceSpwFiles(ctx)
  workspaceFilesCache = ctx.workspaceFilesCache
  return result
}

async function suggestNearbyReference(hit: SpwSelectorHit, source: string, docPath: string) {
  return _suggestNearbyReference(hit, source, docPath, WORKSPACE_ROOT, CONFIG, serverIndex)
}

async function getDocumentText(uri: string) {
  return _getDocumentText(uri, serverIndex)
}

// ── Handler Deps Factory ────────────────────────────────────────
// Single integration point between legacy globals and typed handler clusters.
// An LLM agent reading HandlerDeps knows every dependency available.

/** The workspace's revision id forms, detected once per root from its files (spw-runtime workspace-vcs.ts). */
let idForms: { root: string; forms: readonly ('git_sha1' | 'git_sha256' | 'jj_change')[] } | null = null
function revisionIdForms() {
  if (!idForms || idForms.root !== WORKSPACE_ROOT) idForms = { root: WORKSPACE_ROOT, forms: detectVcs(WORKSPACE_ROOT).idForms }
  return idForms.forms
}

function getDeps(): HandlerDeps {
  return {
    serverIndex,
    config: CONFIG,
    workspaceRoot: WORKSPACE_ROOT,
    revisionIdForms: revisionIdForms(),
    pathFromUri,
    uriFromPath,
    resolveReferencePath,
    suggestNearbyReference,
    defaultRoots,
    mergeRoots,
    getDocumentText,
    getWorkspaceSpwFiles,
    mapWithConcurrency,
    sendNotification,
    refreshCodeLenses,
    log,
    trialRunSpw,
    getRuntimeTrialCacheStats: () => ctx.getRuntimeTrialCacheStats(),
    clearRuntimeTrialCache: (uri?: string) => ctx.clearRuntimeTrialCache(uri),
    loadObservableState,
    observableState,
    observableStateLoadedAt,
  }
}

// ── Diagnostics debounce ────────────────────────────────────────

function debounceDiagnostics(uri: string): void {
  const existing = DIAGNOSTIC_DEBOUNCE.get(uri)
  if (existing) clearTimeout(existing)
  DIAGNOSTIC_DEBOUNCE.set(uri, setTimeout(() => {
    DIAGNOSTIC_DEBOUNCE.delete(uri)
    void _publishDiagnostics(uri, getDeps())
  }, DIAGNOSTIC_DELAY_MS))
}

// ── Request dispatcher ──────────────────────────────────────────

async function handleRequest(message: JsonRpcRequest): Promise<void> {
  const id = message.id ?? null
  // Advance request epoch only — no modulus "tick" notification.
  // Notifications require typed material cause + before/after identities (phase 4+).
  if (serverIndex) {
    serverIndex.tick()
  }

  try {
    const deps = getDeps()
    switch (message.method) {
      case 'initialize': {
        const requestedRoot = parseWorkspaceRoot(message.params)
        clientCapabilities = message.params?.capabilities ?? null
        WORKSPACE_ROOT = await discoverWorkspaceConsumerPath(requestedRoot)
        ctx.workspaceRoot = WORKSPACE_ROOT
        CONFIG = await loadConfig(WORKSPACE_ROOT, message.params?.initializationOptions)
        serverIndex = new ServerIndex(WORKSPACE_ROOT)
        ctx.config = CONFIG
        ctx.serverIndex = serverIndex
        ctx.workspaceFilesCache = null
        workspaceFilesCache = null
        void loadObservableState()
        log(`initialize consumer-authority roots=${Object.keys(CONFIG.roots).length}`)

        sendResult(id, {
          serverInfo: { name: 'spw-lsp', version: '0.3.0' },
          capabilities: {
            textDocumentSync: 1,
            definitionProvider: true,
            declarationProvider: true,
            referencesProvider: true,
            renameProvider: { prepareProvider: true },
            documentLinkProvider: { resolveProvider: false },
            hoverProvider: true,
            documentSymbolProvider: true,
            workspaceSymbolProvider: true,
            codeActionProvider: true,
            executeCommandProvider: { commands: [...LSP_CACHE_COMMANDS] },
            completionProvider: { triggerCharacters: ['@', '~', '/', '#', '$', '[', '('] },
            codeLensProvider: { resolveProvider: false },
            documentFormattingProvider: true,
            documentRangeFormattingProvider: true,
            documentHighlightProvider: true,
            inlayHintProvider: true,
            foldingRangeProvider: true,
            selectionRangeProvider: true,
            linkedEditingRangeProvider: true,
            semanticTokensProvider: {
              legend: SEMANTIC_TOKENS_LEGEND,
              full: true,
              range: false,
            },
            workspace: {
              workspaceFolders: { supported: false, changeNotifications: false },
              fileOperations: { willRename: { filters: [
                { scheme: 'file', pattern: { glob: '**/*', matches: 'file' } },
                { scheme: 'file', pattern: { glob: '**/*', matches: 'folder' } },
              ] } },
            },
            experimental: {
              spw: {
                workspaceManifest: {
                  method: SPW_WORKSPACE_MANIFEST_METHOD_V1,
                  schemaVersion: SPW_WORKSPACE_MANIFEST_SCHEMA_VERSION,
                  surface: SPW_WORKSPACE_MANIFEST_SURFACE,
                  identity: 'uri',
                },
              },
            },
          },
        })

        void serverIndex.scanWorkspace().then(() => {
          log(`workspace scan complete: ${serverIndex.allAnnotations().length} annotations`)
          publishIndexUpdated('scan')
        })
        return
      }

      case 'shutdown':
        SHUTDOWN = true
        sendResult(id, null)
        return

      case 'textDocument/definition':
      case 'textDocument/declaration':
        sendResult(id, await _definition(message.params, deps))
        return

      case 'textDocument/documentLink':
        sendResult(id, await _documentLinks(message.params, deps))
        return

      case 'textDocument/hover':
        sendResult(id, await _hover(message.params, deps))
        return

      case 'textDocument/documentSymbol':
        sendResult(id, _documentSymbols(message.params, deps))
        return

      case 'workspace/symbol':
        sendResult(id, _workspaceSymbols(message.params, deps))
        return

      case 'textDocument/completion':
        sendResult(id, await _completion(message.params, deps))
        return

      case 'textDocument/codeLens':
        sendResult(id, await _codeLens(message.params, deps))
        return

      case 'textDocument/codeAction':
        sendResult(id, await _codeAction(message.params, deps))
        return

      case 'textDocument/formatting':
        sendResult(id, _formatting(message.params, deps))
        return

      case 'textDocument/rangeFormatting':
        sendResult(id, _rangeFormatting(message.params, deps))
        return

      case 'textDocument/documentHighlight':
        sendResult(id, _documentHighlight(message.params, deps))
        return

      case 'textDocument/inlayHint':
        sendResult(id, await _inlayHints(message.params, deps))
        return

      case 'textDocument/references':
        sendResult(id, await _references(message.params, deps))
        return

      case 'textDocument/prepareRename':
        sendResult(id, await _prepareRename(message.params, deps))
        return

      case 'textDocument/rename':
        sendResult(id, await _rename(message.params, deps))
        return

      case 'workspace/willRenameFiles':
        sendResult(id, await (await import('./handlers/rename-files')).willRenameFiles(message.params, deps))
        return

      case 'textDocument/selectionRange':
        sendResult(id, (await import('./handlers/structure')).selectionRanges(message.params, deps))
        return

      case 'textDocument/linkedEditingRange':
        sendResult(id, (await import('./handlers/structure')).linkedEditingRanges(message.params, deps))
        return

      case 'textDocument/foldingRange':
        sendResult(id, _foldingRanges(message.params, deps))
        return

      case 'textDocument/semanticTokens/full':
        sendResult(id, _semanticTokens(message.params, deps))
        return

      case 'spw/select': {
        const uri = message.params?.textDocument?.uri
        const source = uri ? await getDocumentText(uri) : null
        sendResult(id, source ? selectPathRefs(source) : [])
        return
      }

      case 'spw/annotations': {
        const entries = serverIndex.allAnnotations().map(e => ({
          ...e,
          // Client expects a string URI; we store raw file paths
          uri: uriFromPath(e.file)
        }))
        sendResult(id, entries)
        return
      }

      case 'spw/contextAtPosition': {
        const uri = message.params?.uri
        const position = message.params?.position
        if (typeof uri !== 'string' || typeof position?.line !== 'number' || typeof position?.character !== 'number') {
          sendResult(id, null)
          return
        }

        sendResult(id, serverIndex.getContextAtPosition(uri, position))
        return
      }

      case SPW_WORKSPACE_MANIFEST_METHOD_V1: {
        sendResult(id, await _workspaceManifestV1(deps))
        return
      }

      case 'spw/workspaceTemperature': {
        sendResult(id, _workspaceTemperature(deps))
        return
      }

      case 'spw/cacheReflection': {
        sendResult(id, await _buildRichCacheReflection(deps))
        return
      }

      case 'spw/cacheAction': {
        sendResult(id, await _executeCacheAction(message.params, deps))
        return
      }

      case 'workspace/executeCommand': {
        const command = String(message.params?.command ?? '')
        const args = Array.isArray(message.params?.arguments) ? message.params.arguments : []
        const action = commandToCacheAction(command)
        if (action) {
          const uriArg = typeof args[0] === 'string' ? args[0] : args[0]?.uri
          sendResult(id, await _executeCacheAction({ action, uri: uriArg }, deps))
          return
        }
        sendError(id, -32601, `Unknown command: ${command}`)
        return
      }

      case 'spw/referenceGraph':
      case 'spw/corpus': {
        sendResult(id, await _buildReferenceGraph(deps))
        return
      }

      case 'spw/operatorFrequency':
      case 'spw/phaseContext':
      case 'spw/resonance':
      case 'spw/registerSnapshot':
      case 'spw/formSequence':
      case 'spw/geometry':
      case 'spw/particles':
      case 'spw/questionFold':
      case 'spw/formContext':
      case 'spw/activity':
      case 'spw/surfaceProfile':
      case 'spw/phraseScan':
      case 'spw/channelPolicy':
      case 'spw/flowProtocol':
      case 'spw/geometricResonance':
      case 'spw/probeMeasure':
      case 'spw/kinematics':
      case 'spw/particleField':
      case 'spw/particleEcology': {
        const probe = handleSpwProbe(message.method, message.params, deps)
        sendResult(id, await Promise.resolve(probe))
        return
      }

      default:
        if (typeof id === 'number' || typeof id === 'string') {
          sendError(id, -32601, `Method not found: ${message.method}`)
        }
        return
    }
  } catch (error) {
    const errorName = error instanceof Error ? error.name : 'UnknownError'
    log(`request failed method=${message.method} error=${errorName}`)
    sendError(id, -32603, 'Internal error', { code: 'SPW_INTERNAL_ERROR' })
  }
}

// ── Notification handler ────────────────────────────────────────

function handleNotification(message: JsonRpcRequest): void {
  switch (message.method) {
    case 'initialized':
    {
      // Clients that only send the file events a server registers (Neovim) get the same
      // watchers VS Code used to register for itself.
      const registration = watchedFilesRegistration(clientCapabilities)
      if (registration) ctx.sendRequest('client/registerCapability', registration)
      return
    }

    case 'exit':
      process.exit(SHUTDOWN ? 0 : 1)

    case 'textDocument/didOpen': {
      const uri = message.params?.textDocument?.uri
      const text = message.params?.textDocument?.text
      const version = documentVersion(message.params?.textDocument?.version)
      if (typeof uri !== 'string' || typeof text !== 'string' || version === null) return
      const filePath = pathFromUri(uri)
      if (!filePath) return
      serverIndex.openDocument(uri, filePath, text, version)
      debounceDiagnostics(uri)
      return
    }

    case 'textDocument/didChange': {
      const uri = message.params?.textDocument?.uri
      const version = documentVersion(message.params?.textDocument?.version)
      const changes = Array.isArray(message.params?.contentChanges) ? message.params.contentChanges : []
      const latest = changes[changes.length - 1]
      if (typeof uri !== 'string' || typeof latest?.text !== 'string' || version === null) return
      serverIndex.updateDocument(uri, latest.text, version)
      debounceDiagnostics(uri)
      return
    }

    case 'textDocument/didSave': {
      const uri = message.params?.textDocument?.uri
      if (!uri) return
      serverIndex.saveDocument(uri)
      debounceDiagnostics(uri)
      loadObservableState()
      // A save can add or remove a reference, which moves every count.
      invalidateReferenceGraph()
      publishIndexUpdated('save')
      return
    }

    case 'textDocument/didClose': {
      const uri = message.params?.textDocument?.uri
      if (!uri) return
      serverIndex.closeDocument(uri)
      sendNotification('textDocument/publishDiagnostics', { uri, diagnostics: [] })
      return
    }

    case 'workspace/didChangeWatchedFiles': {
      const changes = Array.isArray(message.params?.changes) ? message.params.changes : []
      const refreshes: Promise<void>[] = []
      let surfacesMoved = false
      for (const change of changes as Array<{ uri: string; type: number }>) {
        const filePath = pathFromUri(change.uri)
        if (!filePath) continue
        if (filePath.endsWith('.spw')) {
          refreshes.push(serverIndex.refreshFileAnnotations(filePath))
          surfacesMoved = true
        } else if (change.type === 3) {
          // A deleted folder arrives as one event for the folder, none for its files.
          serverIndex.forgetFilesUnder(filePath)
          surfacesMoved = true
        }
      }
      // A generator rewriting a tree, or a checkout, moves citation counts as a save does.
      if (surfacesMoved) {
        invalidateReferenceGraph()
        void Promise.all(refreshes).then(() => publishIndexUpdated('watched-files'))
      }
      return
    }

    case '$/cancelRequest':
      return

    default:
      return
  }
}

// ── Transport ───────────────────────────────────────────────────

serverIndex = new ServerIndex(WORKSPACE_ROOT)

function processIncoming(): void {
  while (true) {
    const headerEnd = incoming.indexOf('\r\n\r\n')
    if (headerEnd === -1) return

    const headerRaw = incoming.subarray(0, headerEnd).toString('utf8')
    const lengthLine = headerRaw
      .split('\r\n')
      .find((line) => line.toLowerCase().startsWith('content-length:'))
    if (!lengthLine) {
      incoming = incoming.subarray(headerEnd + 4)
      continue
    }

    const contentLength = Number(lengthLine.split(':')[1]?.trim() ?? '')
    if (!Number.isFinite(contentLength) || contentLength < 0) {
      incoming = incoming.subarray(headerEnd + 4)
      continue
    }

    const messageStart = headerEnd + 4
    const messageEnd = messageStart + contentLength
    if (incoming.length < messageEnd) return

    const body = incoming.subarray(messageStart, messageEnd).toString('utf8')
    incoming = incoming.subarray(messageEnd)

    let message: JsonRpcRequest
    try {
      message = JSON.parse(body)
    } catch (error) {
      const details = error instanceof Error ? error.message : String(error)
      sendError(null, -32700, 'Parse error', details)
      continue
    }

    if (isClientReply(message)) {
      // The client answering a request the server sent; nothing waits on it.
      continue
    } else if (typeof message.id !== 'undefined') {
      void handleRequest(message)
    } else {
      handleNotification(message)
    }
  }
}

process.stdin.on('data', (chunk: Buffer) => {
  incoming = Buffer.concat([incoming, chunk])
  processIncoming()
})

process.stdin.on('error', (error) => { log(`stdin error: ${error.message}`) })
process.on('uncaughtException', (error) => { log(`uncaughtException: ${error.message}`) })
process.on('unhandledRejection', (error) => {
  const details = error instanceof Error ? error.message : String(error)
  log(`unhandledRejection: ${details}`)
})
