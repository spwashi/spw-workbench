/**
 * Shared process-local FileFactsStore for CLI commands (lint, resolve, census, graph).
 *
 * Syntax/file facts are immutable and content-hashed by (sha256, parserVersion, dialect).
 * Path-dependent alias resolutions live in the store's target-indexed layer so target
 * edits invalidate dependent alias facts even when the referring file is byte-identical.
 */

import {
  FileFactsStore,
  type ExtractFileFactsOptions,
  type FileFactsLookupResult,
} from '@spwashi/spw-seed'

const sharedStore = new FileFactsStore()

export function getSharedFileFactsStore(): FileFactsStore {
  return sharedStore
}

export function getCachedFileFacts(
  source: string,
  options?: ExtractFileFactsOptions,
): FileFactsLookupResult {
  return sharedStore.getOrExtract(source, options)
}

export function resetFileFactsCache(): void {
  sharedStore.clear()
}
