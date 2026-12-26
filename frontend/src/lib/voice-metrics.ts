/**
 * Low-overhead, privacy-preserving voice timing for Android.
 * Records stage durations only; never logs transcripts, prompts, or provider data.
 */
export type VoiceTimingStage =
  | 'transcript_final'
  | 'response_handler'
  | 'command_decision'
  | 'first_token'
  | 'first_tts_enqueue'
  | 'turn_complete';

export class VoiceTimer {
  private startedAt: number | null = null;
  private readonly seen = new Set<VoiceTimingStage>();

  constructor(
    private readonly now: () => number = () => performance.now(),
    private readonly report: (stage: VoiceTimingStage, elapsedMs: number) => void = (stage, elapsedMs) => {
      console.info('[Dexter voice timing]', stage, `${elapsedMs.toFixed(1)}ms from listen start`);
    },
  ) {}

  start(): void {
    this.startedAt = this.now();
    this.seen.clear();
  }

  mark(stage: VoiceTimingStage): number | null {
    if (this.startedAt === null || this.seen.has(stage)) return null;
    this.seen.add(stage);
    const elapsed = Math.max(0, this.now() - this.startedAt);
    this.report(stage, elapsed);
    if (stage === 'turn_complete') this.startedAt = null;
    return elapsed;
  }

  reset(): void {
    this.startedAt = null;
    this.seen.clear();
  }
}

export const voiceTimer = new VoiceTimer();
