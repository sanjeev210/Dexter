/**
 * Sends sentences to a queueing TTS engine immediately, in order, and lets a
 * turn await all of them before it finishes. A failing sentence never blocks
 * the rest, and stale turns stop adding sentences once they are interrupted.
 */
export class SentenceQueue {
  private pending: Promise<void>[] = [];

  constructor(
    private readonly play: (sentence: string) => Promise<void>,
    private readonly isActive: () => boolean = () => true,
  ) {}

  push(sentence: string): void {
    if (!this.isActive()) return;
    let started: Promise<void>;
    try {
      started = Promise.resolve(this.play(sentence)).catch(() => undefined);
    } catch {
      started = Promise.resolve();
    }
    this.pending.push(started);
  }

  async drain(): Promise<void> {
    const pending = this.pending;
    this.pending = [];
    await Promise.all(pending);
  }
}
