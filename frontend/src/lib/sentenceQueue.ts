const SENTENCE_END = /[.!?…।]/;
const ABBREVIATION = /\b(?:mr|mrs|ms|dr|prof|sr|jr|st|vs|etc|e\.g|i\.e)$/i;
const PHRASE_BREAK = /[,;:—–]/;

export type SpeakableSplit = { chunks: string[]; rest: string };

/**
 * Split streamed model text into speakable pieces without cutting words or
 * common abbreviations. Complete sentences are returned as soon as their
 * terminal punctuation arrives; a long unfinished sentence is cut at a
 * natural clause boundary (or a safe space) so speech starts before the whole
 * sentence has streamed. `flush` emits the remaining tail at end of reply.
 */
export function splitSpeakable(
  input: string,
  opts: { flush?: boolean; maxChars?: number } = {},
): SpeakableSplit {
  const maxChars = Math.max(40, opts.maxChars ?? 160);
  let rest = input;
  const chunks: string[] = [];

  const push = (text: string) => {
    const clean = text.trim();
    if (clean) chunks.push(clean);
  };

  for (;;) {
    let cut = -1;
    for (let i = 0; i < rest.length; i++) {
      if (!SENTENCE_END.test(rest[i])) continue;
      const next = rest[i + 1];
      const atEnd = i === rest.length - 1;
      if (next !== undefined && !/\s/.test(next)) continue;
      if (atEnd && !opts.flush) continue;
      if (rest[i] === '.') {
        // Ellipses are pauses inside a thought, not sentence ends.
        if (rest[i - 1] === '.' || rest[i + 1] === '.') continue;
        const before = rest.slice(0, i).trimEnd();
        // "Dr. Smith" and an initial like "A. Smith" are not sentence ends.
        if (ABBREVIATION.test(before) || /(?:^|\s)[A-Za-z]$/.test(before)) continue;
      }
      cut = i + 1;
      break;
    }
    if (cut > 0) {
      push(rest.slice(0, cut));
      rest = rest.slice(cut).replace(/^\s+/, '');
      continue;
    }

    if (rest.length > maxChars) {
      // Prefer a real clause boundary (comma, dash, semicolon) in the lookahead
      // window; otherwise use the last whitespace so words stay intact.
      const window = rest.slice(0, maxChars + 1);
      let phraseCut = -1;
      let spaceCut = -1;
      for (let i = 1; i < window.length; i++) {
        if (PHRASE_BREAK.test(window[i - 1]) && /\s/.test(window[i])) phraseCut = i;
        else if (/\s/.test(window[i])) spaceCut = i;
      }
      const boundary = phraseCut >= 40 ? phraseCut : spaceCut >= 0 ? spaceCut : -1;
      if (boundary > 0) {
        push(rest.slice(0, boundary));
        rest = rest.slice(boundary).replace(/^\s+/, '');
        continue;
      }
    }

    if (opts.flush) {
      push(rest);
      rest = '';
    }
    break;
  }
  return { chunks, rest };
}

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
