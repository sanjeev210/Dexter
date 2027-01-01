import { describe, expect, it } from 'vitest';
import { SentenceQueue, splitSpeakable } from './sentenceQueue';

describe('splitSpeakable', () => {
  it('emits complete sentences as soon as their punctuation and space arrive', () => {
    expect(splitSpeakable('First sentence. Second par')).toEqual({
      chunks: ['First sentence.'],
      rest: 'Second par',
    });
    expect(splitSpeakable('Wait... really? Yes!')).toEqual({ chunks: ['Wait... really?'], rest: 'Yes!' });
    expect(splitSpeakable('Wait... Next. After')).toEqual({ chunks: ['Wait... Next.'], rest: 'After' });
  });

  it('does not split common abbreviations or initials', () => {
    expect(splitSpeakable('Dr. Smith met A. Friend today. Next')).toEqual({
      chunks: ['Dr. Smith met A. Friend today.'],
      rest: 'Next',
    });
  });

  it('cuts an overlong unfinished sentence at a clause or word boundary', () => {
    const long = 'This is a long opening clause that keeps going and going, and then it continues far beyond the phrase limit set here for speech';
    const { chunks, rest } = splitSpeakable(long, { maxChars: 70 });
    expect(chunks[0]).toBe('This is a long opening clause that keeps going and going,');
    expect(chunks.join(' ') + ' ' + rest).toBe(long);
    expect(rest.startsWith('and then')).toBe(true);
  });

  it('flushes the tail at the end of a reply', () => {
    expect(splitSpeakable('A last sentence without punctuation', { flush: true })).toEqual({
      chunks: ['A last sentence without punctuation'],
      rest: '',
    });
    expect(splitSpeakable('One. Two', { flush: true })).toEqual({
      chunks: ['One.', 'Two'],
      rest: '',
    });
    expect(splitSpeakable('   ', { flush: true })).toEqual({ chunks: [], rest: '' });
  });

  it('handles Hindi danda punctuation and keeps non-speech text for the caller to filter', () => {
    expect(splitSpeakable('नमस्ते। मैं ठीक हूँ')).toEqual({ chunks: ['नमस्ते।'], rest: 'मैं ठीक हूँ' });
    expect(splitSpeakable('**', { flush: true }).chunks).toEqual(['**']);
  });
});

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
