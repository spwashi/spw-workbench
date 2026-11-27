/**
 * Multi-plane cache disclosure & interactive cache actions for spw-lsp.
 *
 * Honors docs/theory/spw/cache-field.spw and representational-disclosure.spw:
 *   identity != retention != disclosure != attention.
 * Session concentration and tier aging are reported as observational byproducts
 * of work, never folded into product identity.
 */

import { promises as fs } from 'node:fs'
import path from 'node:path'
import {
  assembleCacheLayers,
  facet,
  formatSpwCard,
  type CacheLayerCard,
  type SpwCardPart,
} from '@spwashi/spw-seed'
import { clearAnchorCache, getAnchorCacheStats } from '../anchor-lines'
import type { HandlerDeps } from '../types'
import { cacheReflection, type CacheReflection } from './cache-reflection'
import { getReferenceGraphStats, invalidateReferenceGraph, resetReferenceGraph } from './reference-graph'

export const LSP_CACHE_COMMANDS = [
  'spw.cache.warmWorkspace',
  'spw.cache.evictUri',
  'spw.cache.pinHot',
  'spw.cache.clearTrials',
  'spw.cache.clearGraph',
  'spw.cache.clearAnchorLru',
] as const

export type LspCacheCommand = (typeof LSP_CACHE_COMMANDS)[number]

export type CacheActionKind =
  | 'inspect'
  | 'warm_workspace'
  | 'evict_uri'
  | 'pin_hot'
  | 'clear_trials'
  | 'clear_graph'
  | 'clear_anchor_lru'

export interface CacheActionParams {
  action?: CacheActionKind
  uri?: string
}

export interface CacheReflectionEnvelope extends CacheReflection {
  attentionRole: 'byproduct_of_care'
  livingCaches: {
    present: boolean
    treeFiles: number
    journalEntries: number
  }
  dualReadSpw: string
}

export interface CacheActionResult {
  ok: boolean
  action: CacheActionKind
  detail: string
  reflection: CacheReflectionEnvelope
}

async function countEntriesSafe(dirPath: string, suffix?: string): Promise<number | null> {
  try {
    const entries = await fs.readdir(dirPath)
    return suffix ? entries.filter((name) => name.endsWith(suffix)).length : entries.length
  } catch {
    return null
  }
}

async function readCollateBankCount(workspaceRoot: string): Promise<number | null> {
  const indexPath = path.join(workspaceRoot, '.spw', 'gen', 'session', 'cli-cache', 'index.json')
  try {
    const raw = await fs.readFile(indexPath, 'utf8')
    const parsed = JSON.parse(raw) as { entries?: unknown[] }
    return Array.isArray(parsed.entries) ? parsed.entries.length : 0
  } catch {
    return null
  }
}

/**
 * Render a CacheReflectionEnvelope as a 0-error parseable Spw dual-read card.
 */
export function formatCacheReflectionSpw(env: Omit<CacheReflectionEnvelope, 'dualReadSpw'>): string {
  const layerGroups: SpwCardPart[] = env.layers.map((layer: CacheLayerCard) => {
    const fields: SpwCardPart[] = [
      facet.atom('surface', layer.surface),
      facet.flag('present', layer.present),
      facet.str('source', layer.source),
    ]
    if (!layer.present && layer.omission) fields.push(facet.str('omission', layer.omission))
    if (layer.next) fields.push(facet.str('next', layer.next))
    if (layer.stats) {
      for (const [k, v] of Object.entries(layer.stats)) {
        if (v !== undefined) fields.push(facet.atom(k, v as string | number | boolean))
      }
    }
    return facet.group(layer.plane, fields)
  })

  const noteItems = env.notes.slice(0, 12).map(
    (n) => `${n.kind}: ${path.basename(n.uri)} — ${n.detail}`,
  )
  const familyItems = env.families.map(
    (f) => `${f.archetype}(${f.volatility})=${f.uris.length}`,
  )

  return formatSpwCard('cache_reflection', [
    facet.atom('surface', 'cache.layer/1'),
    facet.atom('plane', env.plane),
    facet.atom('beat', env.beat),
    facet.atom('tracked', env.tracked),
    facet.atom('concentration', Math.round(env.concentration * 1000) / 1000),
    facet.atom('attention_role', '#byproduct_of_care'),
    facet.str('attention_note', 'session visit concentration schedules inspection only; never enters irRefKey'),
    facet.group('planes', layerGroups),
    facet.group('living_caches', [
      facet.flag('present', env.livingCaches.present),
      facet.atom('tree_top_branches', env.livingCaches.treeFiles),
      facet.atom('journal_entries', env.livingCaches.journalEntries),
    ]),
    facet.list('notes', noteItems),
    facet.list('families', familyItems),
    facet.list('actions', [
      'warm_workspace',
      'evict_uri',
      'pin_hot',
      'clear_trials',
      'clear_graph',
      'clear_anchor_lru',
    ]),
  ])
}

/**
 * Enrich `cacheReflection` with live runtime trial, collate-bank, reference-graph,
 * disk corpus-memo, and `.spw/caches/{tree,journal}` statistics + `dualReadSpw`.
 */
export async function buildRichCacheReflection(deps: HandlerDeps): Promise<CacheReflectionEnvelope> {
  const base = cacheReflection(deps)
  const anchorStats = getAnchorCacheStats()
  const graphStats = getReferenceGraphStats()
  const trialStats = deps.getRuntimeTrialCacheStats?.() ?? { size: 0, uris: [] }

  const [collateCount, diskMemoCount, treeBranches, journalEntries] = await Promise.all([
    readCollateBankCount(deps.workspaceRoot),
    countEntriesSafe(path.join(deps.workspaceRoot, '.spw', 'gen', 'session', 'corpus-memo'), '.product.json'),
    countEntriesSafe(path.join(deps.workspaceRoot, '.spw', 'caches', 'tree')),
    countEntriesSafe(path.join(deps.workspaceRoot, '.spw', 'caches', 'journal')),
  ])

  const totalVisits = [...deps.serverIndex.allDocuments()].reduce((sum, [, d]) => sum + d.visits, 0)
  const hasRuntimeOrBank = trialStats.size > 0 || collateCount !== null
  const hasCorpusMemo = graphStats.cached || diskMemoCount !== null

  const layers = assembleCacheLayers({
    lsp_session_reflection: {
      source: 'language-server session reflection + anchor LRU',
      stats: {
        size: base.tracked,
        visits: totalVisits,
        beat: base.beat,
        anchor_lru: anchorStats.size,
      },
    },
    ...(hasRuntimeOrBank
      ? {
          runtime_cache: {
            source: 'lsp runtime trial cache + cli session collate bank',
            stats: {
              trial_entries: trialStats.size,
              collate_bank: collateCount ?? 0,
            },
          },
        }
      : {}),
    ...(hasCorpusMemo
      ? {
          corpus_memo: {
            source: 'lsp reference graph + disk corpus-memo',
            stats: {
              graph_cached: graphStats.cached,
              graph_stale: graphStats.stale,
              graph_generation: graphStats.generation,
              disk_memos: diskMemoCount ?? 0,
            },
          },
        }
      : {}),
  })

  const partial: Omit<CacheReflectionEnvelope, 'dualReadSpw'> = {
    ...base,
    layers,
    attentionRole: 'byproduct_of_care',
    livingCaches: {
      present: treeBranches !== null || journalEntries !== null,
      treeFiles: treeBranches ?? 0,
      journalEntries: journalEntries ?? 0,
    },
  }

  return {
    ...partial,
    dualReadSpw: formatCacheReflectionSpw(partial),
  }
}

export function commandToCacheAction(command: string): CacheActionKind | null {
  switch (command) {
    case 'spw.cache.warmWorkspace':
      return 'warm_workspace'
    case 'spw.cache.evictUri':
      return 'evict_uri'
    case 'spw.cache.pinHot':
      return 'pin_hot'
    case 'spw.cache.clearTrials':
      return 'clear_trials'
    case 'spw.cache.clearGraph':
      return 'clear_graph'
    case 'spw.cache.clearAnchorLru':
      return 'clear_anchor_lru'
    default:
      return null
  }
}

/**
 * Execute an interactive cache action across LSP retention planes and return
 * the updated multi-plane reflection card.
 */
export async function executeCacheAction(
  params: CacheActionParams | undefined,
  deps: HandlerDeps,
): Promise<CacheActionResult> {
  const action: CacheActionKind = params?.action ?? 'inspect'
  const uri = typeof params?.uri === 'string' ? params.uri : undefined
  let ok = true
  let detail = 'inspected retention planes'

  switch (action) {
    case 'warm_workspace': {
      await deps.serverIndex.scanWorkspace()
      invalidateReferenceGraph()
      detail = `re-indexed workspace (${deps.serverIndex.allAnnotations().length} annotations)`
      break
    }
    case 'evict_uri': {
      if (!uri) {
        ok = false
        detail = 'evict_uri requires a document uri'
      } else {
        const evicted = deps.serverIndex.evictDocument(uri)
        deps.clearRuntimeTrialCache?.(uri)
        const filePath = deps.pathFromUri(uri)
        if (filePath) clearAnchorCache(filePath)
        const open = deps.serverIndex.getDocument(uri)?.open
        ok = evicted || !!open
        detail = open ? 'cleared trial and anchor caches while retaining the open buffer' : evicted ? `evicted ${path.basename(uri)} from LSP document & trial caches` : `uri not cached: ${path.basename(uri)}`
      }
      break
    }
    case 'pin_hot': {
      if (!uri) {
        ok = false
        detail = 'pin_hot requires a document uri'
      } else {
        const pinned = deps.serverIndex.pinHotDocument(uri)
        ok = pinned
        detail = pinned ? `pinned ${path.basename(uri)} to hot retention tier` : `uri not tracked: ${path.basename(uri)}`
      }
      break
    }
    case 'clear_trials': {
      const cleared = deps.clearRuntimeTrialCache?.() ?? 0
      detail = `cleared ${cleared} runtime trial cache entr${cleared === 1 ? 'y' : 'ies'}`
      break
    }
    case 'clear_graph': {
      resetReferenceGraph()
      detail = 'cleared reference graph memo'
      break
    }
    case 'clear_anchor_lru': {
      const cleared = clearAnchorCache()
      detail = `cleared ${cleared} anchor-line LRU entr${cleared === 1 ? 'y' : 'ies'}`
      break
    }
    case 'inspect':
    default:
      break
  }

  const reflection = await buildRichCacheReflection(deps)
  return { ok, action, detail, reflection }
}
