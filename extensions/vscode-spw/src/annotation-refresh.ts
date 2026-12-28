/**
 * Pure refresh coordinator for AnnotationIndex (Concepts + Spirit views).
 *
 * Replaces blind post-save timers with server-driven refreshes:
 * - Coalesces bursts of `spw/indexUpdated` notifications into a single fetch
 *   (plus at most one trailing follow-up if another update arrives while a
 *   fetch is in flight).
 * - Assigns a monotonic sequence number to every fetch and discards any reply
 *   older than the latest completed refresh, so a slow earlier reply never
 *   overwrites a newer index state.
 */

export class AnnotationRefreshCoordinator<T> {
  private nextSeq = 0
  private latestCompletedSeq = 0
  private inFlight = 0
  private microtaskScheduled = false
  private pendingFollowUp = false
  private disposed = false

  constructor(
    private readonly fetch: () => Promise<T>,
    private readonly apply: (value: T) => void,
  ) {}

  /** Coalesced refresh trigger (used by server `spw/indexUpdated` notifications). */
  schedule(): void {
    if (this.disposed) return
    if (this.inFlight > 0) {
      this.pendingFollowUp = true
      return
    }
    if (this.microtaskScheduled) return
    this.microtaskScheduled = true
    queueMicrotask(() => {
      this.microtaskScheduled = false
      if (this.disposed) return
      void this.refreshNow()
    })
  }

  /**
   * Run one refresh immediately. Returns true if the reply was applied, or
   * false if it failed, was disposed, or was superseded by a newer completed reply.
   */
  async refreshNow(): Promise<boolean> {
    if (this.disposed) return false
    const seq = ++this.nextSeq
    this.inFlight += 1
    try {
      const value = await this.fetch()
      if (this.disposed || seq < this.latestCompletedSeq) {
        return false
      }
      this.latestCompletedSeq = seq
      this.apply(value)
      return true
    } catch {
      return false
    } finally {
      this.inFlight -= 1
      if (!this.disposed && this.inFlight === 0 && this.pendingFollowUp) {
        this.pendingFollowUp = false
        this.schedule()
      }
    }
  }

  dispose(): void {
    this.disposed = true
    this.pendingFollowUp = false
  }
}
