import { describe, expect, it } from 'vitest'
import { AnnotationRefreshCoordinator } from './annotation-refresh'
import {
  SPW_INDEX_UPDATED_NOTIFICATION,
  createSpwCustomRequestClient,
  type SpwAnnotationRecord,
} from './lsp/custom-requests'
import { bucketByPhase, conceptKey } from './views/annotation-kinds'

function record(name: string, kind: SpwAnnotationRecord['kind'] = 'anchor'): SpwAnnotationRecord {
  return {
    uri: 'file:///repo/external.spw',
    line: 0,
    kind,
    name,
    framePath: [],
  }
}

function viewSnapshot(entries: readonly SpwAnnotationRecord[]) {
  const concepts = [...new Set(entries.map((entry) => conceptKey(entry)))].sort()
  const spirit = bucketByPhase(entries).map((bucket) => ({
    sigil: bucket.phase.sigil,
    names: bucket.entries.map((entry) => entry.name).sort(),
  }))
  return { concepts, spirit }
}

describe('AnnotationRefreshCoordinator', () => {
  it('refreshes Concepts and Spirit on server spw/indexUpdated across create, rename twice, and delete without manual saves', async () => {
    const serverStates: SpwAnnotationRecord[][] = [
      [],
      [record('alpha_one')],
      [record('beta_two')],
      [record('gamma_three')],
      [],
    ]
    let stateIdx = 0
    let listener: ((params: unknown) => void) | undefined

    const client = createSpwCustomRequestClient({
      sendRequest: async <R,>(method: string) => {
        if (method !== 'spw/annotations') throw new Error(`unexpected ${method}`)
        return serverStates[stateIdx]! as R
      },
      onNotification: <P,>(method: string, handler: (params: P) => void) => {
        if (method === SPW_INDEX_UPDATED_NOTIFICATION) listener = params => handler(params as P)
        return { dispose: () => { listener = undefined } }
      },
    })

    let applied: SpwAnnotationRecord[] = []
    let updates = 0
    const coordinator = new AnnotationRefreshCoordinator(
      () => client.annotations(),
      (records) => {
        applied = records
        updates += 1
      },
    )
    const sub = client.onIndexUpdated!(() => coordinator.schedule())

    const flush = async () => {
      await Promise.resolve()
      await Promise.resolve()
      await new Promise((resolve) => setTimeout(resolve, 0))
    }

    await coordinator.refreshNow()
    expect(viewSnapshot(applied)).toEqual(viewSnapshot(serverStates[0]!))

    for (let step = 1; step < serverStates.length; step += 1) {
      stateIdx = step
      listener?.({ revision: step, reason: 'watched-files' })
      await flush()
      // Both Concepts and Spirit projections match a fresh rebuild from the server snapshot.
      expect(viewSnapshot(applied)).toEqual(viewSnapshot(serverStates[step]!))
    }
    expect(updates).toBe(5)

    sub.dispose()
    coordinator.dispose()
  })

  it('coalesces synchronous bursts into a single fetch and at most one trailing follow-up', async () => {
    let fetches = 0
    let resolveFirst!: (records: SpwAnnotationRecord[]) => void
    const coordinator = new AnnotationRefreshCoordinator(
      () => {
        fetches += 1
        if (fetches === 1) {
          return new Promise<SpwAnnotationRecord[]>((resolve) => { resolveFirst = resolve })
        }
        return Promise.resolve([record('settled')])
      },
      () => {},
    )

    // Synchronous burst of 5 notifications collapses to 1 fetch.
    for (let i = 0; i < 5; i += 1) coordinator.schedule()
    await Promise.resolve()
    expect(fetches).toBe(1)

    // Another burst while fetch #1 is still in flight collapses to 1 trailing follow-up.
    coordinator.schedule()
    coordinator.schedule()
    coordinator.schedule()
    resolveFirst([record('first')])
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(fetches).toBe(2)

    coordinator.dispose()
  })

  it('discards delayed replies older than the latest completed refresh', async () => {
    const deferreds: Array<(records: SpwAnnotationRecord[]) => void> = []
    let applied: SpwAnnotationRecord[] = []
    let applyCount = 0

    const coordinator = new AnnotationRefreshCoordinator(
      () => new Promise<SpwAnnotationRecord[]>((resolve) => { deferreds.push(resolve) }),
      (records) => {
        applied = records
        applyCount += 1
      },
    )

    const first = coordinator.refreshNow()
    const second = coordinator.refreshNow()
    expect(deferreds).toHaveLength(2)

    // Second reply completes first with the newer annotation.
    deferreds[1]!([record('newer_name')])
    expect(await second).toBe(true)
    expect(viewSnapshot(applied)).toEqual(viewSnapshot([record('newer_name')]))

    // First reply arrives late with the stale annotation and MUST be discarded.
    deferreds[0]!([record('stale_name')])
    expect(await first).toBe(false)
    expect(viewSnapshot(applied)).toEqual(viewSnapshot([record('newer_name')]))
    expect(applyCount).toBe(1)

    coordinator.dispose()
  })
})
