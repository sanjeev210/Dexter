import { describe, expect, it } from 'vitest';
import { SentenceQueue } from './sentenceQueue';

describe('SentenceQueue', () => {
  it('starts every sentence immediately in order and drains once all finish', async () => {
    const calls: string[] = [];
    const resolve: Array<() => void> = [];
    const queue = new SentenceQueue((text) => {
      calls.push(text);
      return new Promise<void>((done) => resolve.push(done));
    });

    queue.push('First.');
    queue.push('Second.');
    expect(calls).toEqual(['First.', 'Second.']); // both sent before the first ends

    let drained = false;
    const done = queue.drain().then(() => {
      drained = true;
    });
    await Promise.resolve();
    expect(drained).toBe(false);

    resolve[0]();
    await Promise.resolve();
    expect(drained).toBe(false);

    resolve[1]();
    await done;
    expect(drained).toBe(true);
  });

  it('ignores sentences pushed after the turn became inactive', () => {
    let active = true;
    const calls: string[] = [];
    const queue = new SentenceQueue((text) => {
      calls.push(text);
      return Promise.resolve();
    }, () => active);

    queue.push('First.');
    active = false;
    queue.push('Stale.');

    expect(calls).toEqual(['First.']);
  });

  it('continues after a sentence rejects and drain still resolves', async () => {
    const calls: string[] = [];
    const queue = new SentenceQueue(async (text) => {
      calls.push(text);
      if (text === 'Broken.') throw new Error('voice failed');
    });

    queue.push('Broken.');
    queue.push('Next.');

    await expect(queue.drain()).resolves.toBeUndefined();
    expect(calls).toEqual(['Broken.', 'Next.']);
  });

  it('isolates a synchronous failure and still sends later sentences', async () => {
    const calls: string[] = [];
    const queue = new SentenceQueue((text) => {
      calls.push(text);
      if (text === 'Broken.') throw new Error('voice failed');
      return Promise.resolve();
    });

    expect(() => queue.push('Broken.')).not.toThrow();
    queue.push('Next.');

    await expect(queue.drain()).resolves.toBeUndefined();
    expect(calls).toEqual(['Broken.', 'Next.']);
  });

  it('clears after drain so the queue can be reused and a second drain is empty', async () => {
    const calls: string[] = [];
    const queue = new SentenceQueue((text) => {
      calls.push(text);
      return Promise.resolve();
    });

    queue.push('First.');
    await queue.drain();
    await queue.drain();
    queue.push('Second.');
    await queue.drain();

    expect(calls).toEqual(['First.', 'Second.']);
  });
});
