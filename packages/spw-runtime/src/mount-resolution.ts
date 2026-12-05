/**
 * Where a mounted consumer's Spw roots resolve: the shape site-install.ts reads
 * from disk. Kept apart from that reader, which needs node:fs, so the package
 * root can name the shape (session/consumer.ts) and stay type-checkable in a
 * browser build with no Node types installed.
 */
export interface SpwMountResolution {
  siteRoot: string
  spwRoot: string
  mountFile: string
  trackedVersion: string | null
  workbenchRoot: string
  specRoot: string | null
  cliRoot: string | null
  lspRoot: string | null
  engagedSurfaces: string[]
  resolutionPaths: string[]
}
