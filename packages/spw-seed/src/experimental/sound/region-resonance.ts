/**
 * The named-container relations of two regions (../container-relations.ts),
 * sounded. Each container carries the clicks of its open and close, labeled
 * with its identifier: a shared landmark sounds once, and a change crosses out
 * of the old form and into the new.
 */
import { readContainers, relateContainers, type ContainerReading, type ContainerRelation, type NamedContainer } from '../container-relations'
import { scanPairLabels } from '../pair-labels'
import { PAIR_SOUND, labelTimbre, pairSound, type PairClick, type PairSoundSettings } from './pair-sound'

export interface RegionContainer extends NamedContainer {
  open: PairClick
  close: PairClick
}

export type ResonanceRegion = ContainerReading<RegionContainer>
export type ResonanceRelation = ContainerRelation<RegionContainer>

export interface RegionResonance {
  reference: ResonanceRegion
  candidate: ResonanceRegion
  /** Null when either input cannot describe a tree of paired braces. */
  relations: ResonanceRelation[] | null
}

/** A shared landmark sounds once. A change crosses out of the old form and into the new. */
export function resonanceClicks(relation: ResonanceRelation): PairClick[] {
  switch (relation.kind) {
    case 'shared':
    case 'added': return [relation.after.open]
    case 'removed': return [relation.before.close]
    case 'moved':
    case 'changed-kind': return [relation.before.close, relation.after.open]
    case 'ambiguous': return []
  }
}

/** Prepare a region for repeated comparisons using the same cue settings. */
export function readResonanceRegion(source: string, settings: PairSoundSettings = PAIR_SOUND): ResonanceRegion {
  const scan = scanPairLabels(source)
  const reading = readContainers(source, scan)
  if (!reading.containers.length) return { ...reading, containers: [] }
  const clicks = new Map(pairSound(scan, settings).clicks.map((click) => [click.at, click]))
  return {
    ...reading,
    containers: reading.containers.map((container) => {
      const timbre = labelTimbre(container.identifier)
      return {
        ...container,
        open: { ...clicks.get(container.pair.open.at)!, label: container.identifier, timbre },
        close: { ...clicks.get(container.pair.close.at)!, label: container.identifier, timbre },
      }
    }),
  }
}

/** Compare two prepared regions; the relations are container-relations.ts's, carrying clicks. */
export function compareResonanceRegions(reference: ResonanceRegion, candidate: ResonanceRegion): RegionResonance {
  return { reference, candidate, relations: relateContainers(reference, candidate) }
}

export function regionResonance(
  referenceSource: string,
  candidateSource: string,
  settings: PairSoundSettings = PAIR_SOUND,
): RegionResonance {
  return compareResonanceRegions(readResonanceRegion(referenceSource, settings), readResonanceRegion(candidateSource, settings))
}
