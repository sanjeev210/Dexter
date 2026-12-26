/**
 * One Android listen at a time. Each listen gets a cycle token; stop, cancel,
 * interrupt or a newer listen makes older promises stale so a late final
 * result can never be answered twice or replace the current listen.
 */
export class ListenGuard {
  private cycle = 0;
  private inFlight = false;

  /** Start a new listen cycle, or null when one is already in flight. */
  start(): number | null {
    if (this.inFlight) return null;
    this.inFlight = true;
    return ++this.cycle;
  }

  /** True while `cycle` is still the active listen. */
  current(cycle: number): boolean {
    return cycle === this.cycle;
  }

  /** The listen for `cycle` finished. Returns false if it was already stale. */
  finish(cycle: number): boolean {
    if (cycle !== this.cycle) return false;
    this.inFlight = false;
    return true;
  }

  /** Stop/cancel/replace: any pending listen is stale from now on. */
  cancel(): void {
    this.cycle++;
    this.inFlight = false;
  }
}
