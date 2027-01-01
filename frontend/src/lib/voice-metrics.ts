/**
 * Low-overhead, privacy-preserving voice timing for Android.
 * Records stage durations only; never logs transcripts, prompts, or provider data.
 */
export type VoiceTimingStage =
  | 'speech_end'
  | 'transcript_final'
  | 'response_handler'
  | 'command_decision'
  | 'first_token'
  | 'first_tts_enqueue'
  | 'tts_first_audio'
  | 'first_audible_playback'
  | 'turn_complete';

export type VoiceTimingSnapshot = {
  fromSpeechEnd: boolean;
  stages: Partial<Record<VoiceTimingStage, number>>;
};

export class VoiceTimer {
  private startedAt: number | null = null;
  private speechEndAt: number | null = null;
  private readonly seen = new Set<VoiceTimingStage>();
  private last: Partial<Record<VoiceTimingStage, number>> = {};

  constructor(
    private readonly now: () => number = () => performance.now(),
    private readonly report: (stage: VoiceTimingStage, elapsedMs: number) => void = (stage, elapsedMs) => {
      console.info('[Dexter voice timing]', stage, `${elapsedMs.toFixed(1)}ms from speech end`);
    },
  ) {}

  start(): void {
    this.startedAt = this.now();
    this.speechEndAt = null;
    this.seen.clear();
    this.last = {};
  }

  mark(stage: VoiceTimingStage): number | null {
    if (this.startedAt === null || this.seen.has(stage)) return null;
    const now = this.now();
    if (stage === 'speech_end') this.speechEndAt = now;
    // Every stage after speech end is measured from there, so recognition and
    // response latency are not mixed with how long the user took to speak.
    const base = stage === 'speech_end' ? this.startedAt : (this.speechEndAt ?? this.startedAt);
    const elapsed = Math.max(0, now - base);
    this.seen.add(stage);
    this.last[stage] = elapsed;
    this.report(stage, elapsed);
    if (stage === 'turn_complete') this.startedAt = null;
    return elapsed;
  }

  snapshot(): VoiceTimingSnapshot {
    return { fromSpeechEnd: this.speechEndAt !== null, stages: { ...this.last } };
  }

  reset(): void {
    this.startedAt = null;
    this.speechEndAt = null;
    this.seen.clear();
    this.last = {};
  }
}

export type VoiceTimingSummary = { count: number; median: number; p95: number };

/**
 * Median and nearest-rank p95 from real measured samples (milliseconds).
 * Returns null when nothing has been measured yet: never invent a number.
 */
export function summarizeVoiceTimings(samples: readonly number[]): VoiceTimingSummary | null {
  const xs = samples.filter((n) => Number.isFinite(n) && n >= 0).slice().sort((a, b) => a - b);
  if (!xs.length) return null;
  const mid = Math.floor(xs.length / 2);
  const median = xs.length % 2 ? xs[mid] : (xs[mid - 1] + xs[mid]) / 2;
  const rank = Math.min(xs.length, Math.max(1, Math.ceil(0.95 * xs.length)));
  return { count: xs.length, median, p95: xs[rank - 1] };
}

export const voiceTimer = new VoiceTimer();
