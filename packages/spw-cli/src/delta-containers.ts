/**
 * spw delta --containers: the named containers of two revisions related by name
 * and nesting (seed container-relations), printed as a card beside the change
 * report. The change report says which labels and nest paths came or went;
 * this says which named container moved under another parent, changed kind,
 * arrived or left, and which names repeat too often to match.
 */

import {
  describeContainerRelation,
  readContainers,
  relateContainers,
  type ContainerReading,
  type ContainerRelation,
} from '@spwashi/spw-seed'

export interface RevisionContainers {
  before: ContainerReading
  after: ContainerReading
  /** Null when either revision is not a whole, noncrossing brace tree. */
  relations: ContainerRelation[] | null
}

const KINDS = ['shared', 'moved', 'changed-kind', 'added', 'removed', 'ambiguous'] as const

export function relateRevisionContainers(before: string, after: string): RevisionContainers {
  const reference = readContainers(before)
  const candidate = readContainers(after)
  return { before: reference, after: candidate, relations: relateContainers(reference, candidate) }
}

function counts(relations: readonly ContainerRelation[]): Record<(typeof KINDS)[number], number> {
  const tally = Object.fromEntries(KINDS.map((kind) => [kind, 0])) as Record<(typeof KINDS)[number], number>
  for (const relation of relations) tally[relation.kind]++
  return tally
}

const why = ({ before, after }: RevisionContainers): string =>
  `before: ${before.unpaired} unpaired, ${before.crossings} crossing; after: ${after.unpaired} unpaired, ${after.crossings} crossing`

export function containersJson(revision: RevisionContainers) {
  const { before, after, relations } = revision
  return {
    compared: relations !== null,
    ...(relations === null ? { why: why(revision) } : {}),
    unnamed: { before: before.anonymous, after: after.anonymous },
    counts: relations ? counts(relations) : null,
    changes: (relations ?? []).filter((relation) => relation.kind !== 'shared').map((relation) => ({
      kind: relation.kind,
      identifier: relation.kind === 'ambiguous' ? relation.identifier : (relation.kind === 'added' ? relation.after : relation.before).identifier,
      text: describeContainerRelation(relation),
    })),
  }
}

/** The card: counts, unnamed containers on each side, and one quoted line per change. */
export function formatContainersSpw(revision: RevisionContainers): string {
  const { before, after, relations } = revision
  if (relations === null) {
    return ['^["containers"]{', '  compared: "no"', `  why: ${JSON.stringify(why(revision))}`, '}'].join('\n')
  }
  const tally = counts(relations)
  const changes = relations.filter((relation) => relation.kind !== 'shared').map((relation) => JSON.stringify(describeContainerRelation(relation)))
  return [
    '^["containers"]{',
    `  counts: .{ ${KINDS.map((kind) => `${kind.replace('-', '_')}: ${tally[kind]}`).join(', ')} }`,
    `  unnamed: .{ before: ${before.anonymous}, after: ${after.anonymous} }`,
    changes.length ? `  changes: [\n${changes.map((line) => `    ${line}`).join(',\n')}\n  ]` : '  changes: []',
    '}',
  ].join('\n')
}
