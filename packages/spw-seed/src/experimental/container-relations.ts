/**
 * The named brace containers of two regions, related by name and nesting: a
 * structural diff a host can print, say or sound. A container is named by its
 * explicit pair label or the name written before its open (address.ts
 * pairIdentifier); unnamed containers are counted, never matched.
 *
 *   readContainers    The named containers of one region, each with its path.
 *   relateContainers  Unique full paths match first ('shared'). A name left
 *                     unique on both sides changed parent ('moved') or kind
 *                     ('changed-kind'); a name on one side only was 'added' or
 *                     'removed'; repeated names with no unique correspondence
 *                     stay 'ambiguous'.
 *
 * Independent of text offsets and prose. Null relations when either region is
 * not a whole, noncrossing brace tree. Projections stay outside: spw delta
 * prints the relations, sound/region-resonance.ts sounds them. Browser-safe.
 */

import { pairIdentifier } from './address'
import { scanPairLabels, type BraceKind, type BracePair, type PairLabelScan } from './pair-labels'

export type ContainerPath = ReadonlyArray<{ kind: BraceKind; identifier: string | null }>

export interface NamedContainer {
  identifier: string
  kind: BraceKind
  /** Structural address inside the region, outermost first, ending with this container. Null identifies an unnamed ancestor. */
  path: ContainerPath
  pair: BracePair
}

export interface ContainerReading<C extends NamedContainer = NamedContainer> {
  containers: C[]
  anonymous: number
  unpaired: number
  crossings: number
}

export type ContainerRelation<C extends NamedContainer = NamedContainer> =
  | { kind: 'shared' | 'moved' | 'changed-kind'; before: C; after: C }
  | { kind: 'removed'; before: C }
  | { kind: 'added'; after: C }
  | { kind: 'ambiguous'; identifier: string; before: C[]; after: C[] }

/** Read one region's named containers once, for any number of comparisons. */
export function readContainers(source: string, scan: PairLabelScan = scanPairLabels(source)): ContainerReading {
  const reading: ContainerReading = {
    containers: [],
    anonymous: 0,
    unpaired: scan.unreleased.length + scan.stray.length,
    crossings: scan.crossings.length,
  }
  if (!scan.whole || !scan.tree) return reading
  const stack: Array<ContainerPath[number] & { end: number }> = []
  for (const pair of scan.pairs) {
    while (stack.length && stack[stack.length - 1]!.end < pair.open.at) stack.pop()
    const identifier = pairIdentifier(source, pair)
    stack.push({ kind: pair.kind, identifier, end: pair.close.at })
    if (identifier === null) {
      reading.anonymous++
      continue
    }
    const path = stack.map(({ kind, identifier }) => ({ kind, identifier }))
    reading.containers.push({ identifier, kind: pair.kind, path, pair })
  }
  return reading
}

function groupBy<C>(containers: C[], key: (container: C) => string): Map<string, C[]> {
  const groups = new Map<string, C[]>()
  for (const container of containers) {
    const id = key(container)
    const group = groups.get(id)
    if (group) group.push(container)
    else groups.set(id, [container])
  }
  return groups
}

const pathKey = (container: NamedContainer): string => JSON.stringify(container.path)

/** Relate a reference region's named containers to a candidate's (see the module comment for the order of matching). */
export function relateContainers<C extends NamedContainer>(reference: ContainerReading<C>, candidate: ContainerReading<C>): ContainerRelation<C>[] | null {
  if (reference.unpaired || reference.crossings || candidate.unpaired || candidate.crossings) return null

  const relations: ContainerRelation<C>[] = []
  const referencePaths = groupBy(reference.containers, pathKey)
  const candidatePaths = groupBy(candidate.containers, pathKey)
  const shared = new Set<C>()
  for (const [key, before] of referencePaths) {
    const after = candidatePaths.get(key)
    if (before.length !== 1 || after?.length !== 1) continue
    shared.add(before[0]!)
    shared.add(after[0]!)
    relations.push({ kind: 'shared', before: before[0]!, after: after[0]! })
  }

  const byName = (reading: ContainerReading<C>) => groupBy(reading.containers.filter((container) => !shared.has(container)), (container) => container.identifier)
  const referenceNames = byName(reference)
  const candidateNames = byName(candidate)
  for (const name of new Set([...referenceNames.keys(), ...candidateNames.keys()])) {
    const before = referenceNames.get(name) ?? []
    const after = candidateNames.get(name) ?? []
    if (before.length === 0) {
      for (const container of after) relations.push({ kind: 'added', after: container })
    } else if (after.length === 0) {
      for (const container of before) relations.push({ kind: 'removed', before: container })
    } else if (before.length === 1 && after.length === 1) {
      const kind = before[0]!.kind === after[0]!.kind ? 'moved' : 'changed-kind'
      relations.push({ kind, before: before[0]!, after: after[0]! })
    } else {
      relations.push({ kind: 'ambiguous', identifier: name, before, after })
    }
  }
  return relations
}

/** A container's path written out: `{root › [marker › {task`, with … for an unnamed ancestor. */
export function containerPathText(container: NamedContainer): string {
  return container.path.map(({ kind, identifier }) => `${kind}${identifier ?? '…'}`).join(' › ')
}

/** One line for a relation, as spw delta and spw hear print it. */
export function describeContainerRelation(relation: ContainerRelation): string {
  if (relation.kind === 'ambiguous') {
    return `ambiguous ${relation.identifier} (${relation.before.length} reference, ${relation.after.length} candidate)`
  }
  if (relation.kind === 'removed') return `removed ${containerPathText(relation.before)}`
  if (relation.kind === 'added') return `added ${containerPathText(relation.after)}`
  if (relation.kind === 'shared') return `shared ${containerPathText(relation.after)}`
  return `${relation.kind} ${containerPathText(relation.before)} → ${containerPathText(relation.after)}`
}
