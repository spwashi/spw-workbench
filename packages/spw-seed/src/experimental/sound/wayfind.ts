/**
 * Wayfinding timelines for sound and speech (docs/theory/spw/wayfinding.spw),
 * built on the structural names and addresses in ../address.ts:
 *
 *   saidWithClicks One ordered list of a line's spoken clauses and its brace
 *                  clicks, with every click sitting between two clauses (never
 *                  inside a clause's span) and carrying its pair's name.
 *   caretWalkCues  A caret walked across every brace boundary of a text,
 *                  reporting pairMoves crossings and the address at each stop.
 *
 * Browser-safe: pure functions over text, pair-labels, spoken and pair-sound.
 */

import { addressAt, resolvePairName, type SurfaceAddress } from '../address'
import { scanPairLabels } from '../pair-labels'
import { spokenLine, type SpokenClause, type SpokenOptions } from '../spoken'
import { pairMoves, type PairMove } from './earcons'
import { PAIR_SOUND, pairSound, type PairClick, type PairSoundSettings } from './pair-sound'

export const SAID_WITH_CLICKS_SCHEMA = 'spw.said-with-clicks/1' as const

export type SaidWithClickItem =
  | { kind: 'clause'; clause: SpokenClause }
  | { kind: 'click'; click: PairClick; pairName?: string }

export interface SaidWithClicks {
  schema: typeof SAID_WITH_CLICKS_SCHEMA
  source: string
  items: SaidWithClickItem[]
  clauses: SpokenClause[]
  clicks: PairClick[]
}

/**
 * Interleave a line's spoken clauses and its brace clicks into one ordered list.
 * Every click sits between two clauses — never inside a clause's [start, end)
 * span — and carries its resolved pair name so a close can be named aloud.
 */
export function saidWithClicks(
  source: string,
  options: { settings?: PairSoundSettings; spoken?: SpokenOptions } = {},
): SaidWithClicks {
  const settings = options.settings ?? PAIR_SOUND
  const spoken = spokenLine(source, options.spoken)
  const scan = scanPairLabels(source)
  const sound = pairSound(scan, settings)

  const nameByOffset = new Map<number, string>()
  for (const pair of scan.pairs) {
    const { name } = resolvePairName(source, scan, pair)
    nameByOffset.set(pair.open.at, name)
    nameByOffset.set(pair.close.at, name)
  }

  // Place each click at a clause boundary i ∈ [0, clauses.length], bucket i sounding just before clause i.
  // Clauses come in said order, which is not source order (a join's "list of 2" is said before its items), so:
  // - a click sounds after every clause that ends at or before its brace: after the latest-said of them;
  // - a brace inside a clause's span sounds next to it, an open before and a close after, unless another rule puts it later;
  // - braces keep their written order.
  const buckets: Array<Array<{ kind: 'click'; click: PairClick; pairName?: string }>> = Array.from(
    { length: spoken.clauses.length + 1 },
    () => [],
  )

  // Clicks come in source order and keep it: a brace never sounds before the brace written before it.
  let floor = 0
  for (const click of sound.clicks) {
    let after = 0
    let beside = 0
    for (let i = 0; i < spoken.clauses.length; i++) {
      const c = spoken.clauses[i]
      if (c.end <= c.start) continue
      if (c.end <= click.at) after = i + 1
      // Clauses never overlap (spoken.ts), so at most one holds the brace.
      else if (c.start <= click.at) beside = click.edge === 'open' ? i : i + 1
    }
    const slot = Math.max(after, beside, floor)
    floor = slot
    const pairName = nameByOffset.get(click.at)
    buckets[slot].push(pairName ? { kind: 'click', click, pairName } : { kind: 'click', click })
  }

  const items: SaidWithClickItem[] = []
  for (let i = 0; i < spoken.clauses.length; i++) {
    for (const c of buckets[i]) items.push(c)
    items.push({ kind: 'clause', clause: spoken.clauses[i] })
  }
  for (const c of buckets[spoken.clauses.length]) items.push(c)

  return {
    schema: SAID_WITH_CLICKS_SCHEMA,
    source,
    items,
    clauses: spoken.clauses,
    clicks: sound.clicks,
  }
}

export interface CaretWalkStep {
  from: number
  to: number
  move: PairMove
  /** Names of pairs left, innermost first. */
  leftNames: string[]
  /** Names of pairs entered, outermost first. */
  enteredNames: string[]
  /** True when more than 3 pairs were crossed at once (wayfinding.spw: collapse to address). */
  collapsed: boolean
  address: SurfaceAddress
}

/**
 * Walk a caret across every brace boundary of `source`, returning the pairMoves
 * crossing and address at each step (wayfinding.spw caret_walk probe).
 */
export function caretWalkCues(source: string, settings: PairSoundSettings = PAIR_SOUND): CaretWalkStep[] {
  const scan = scanPairLabels(source)
  const stops = new Set<number>([0, source.length])
  for (const pair of scan.pairs) {
    stops.add(Math.min(source.length, pair.open.at + 1))
    stops.add(Math.min(source.length, pair.close.at + 1))
  }
  const ordered = [...stops].sort((a, b) => a - b)
  const steps: CaretWalkStep[] = []
  for (let i = 1; i < ordered.length; i++) {
    const from = ordered[i - 1]
    const to = ordered[i]
    const move = pairMoves(scan, from, to, settings)
    if (move.left.length === 0 && move.entered.length === 0) continue
    const leftNames = move.left.map(({ pair }) => resolvePairName(source, scan, pair).name)
    const enteredNames = move.entered.map(({ pair }) => resolvePairName(source, scan, pair).name)
    const crossed = move.left.length + move.entered.length
    steps.push({
      from,
      to,
      move,
      leftNames,
      enteredNames,
      collapsed: crossed > 3,
      address: addressAt(source, to, scan),
    })
  }
  return steps
}
