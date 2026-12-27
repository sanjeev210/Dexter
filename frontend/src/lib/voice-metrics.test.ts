import { describe, expect, it, vi } from 'vitest';
import { VoiceTimer, type VoiceTimingStage } from './voice-metrics';

describe('VoiceTimer', () => {
  it('reports stage durations from the beginning of a listening cycle', () => {
    let time = 100;
    const report = vi.fn();
    const timer = new VoiceTimer(() => time, report);
    timer.start();
    time = 145;
    expect(timer.mark('transcript_final')).toBe(45);
    time = 210;
    expect(timer.mark('first_token')).toBe(110);
    expect(report.mock.calls).toEqual([
      ['transcript_final', 45],
      ['first_token', 110],
    ]);
  });

  it('reports each stage at most once per cycle', () => {
    let time = 0;
    const report = vi.fn();
    const timer = new VoiceTimer(() => time, report);
    timer.start();
    time = 10;
    expect(timer.mark('first_token')).toBe(10);
    time = 20;
    expect(timer.mark('first_token')).toBeNull();
    expect(report).toHaveBeenCalledTimes(1);
  });

  it('starts a fresh cycle and clears state after completion', () => {
    let time = 10;
    const report = vi.fn();
    const timer = new VoiceTimer(() => time, report);
    timer.start();
    time = 20;
    timer.mark('turn_complete');
    expect(timer.mark('first_token')).toBeNull();
    time = 50;
    timer.start();
    time = 65;
    expect(timer.mark('first_token')).toBe(15);
  });

  it('does not report before a listening cycle starts', () => {
    const report = vi.fn();
    const timer = new VoiceTimer(() => 10, report);
    expect(timer.mark('first_token')).toBeNull();
    expect(report).not.toHaveBeenCalled();
  });

  it('accepts every declared stage', () => {
    const stages: VoiceTimingStage[] = [
      'transcript_final',
      'response_handler',
      'command_decision',
      'first_token',
      'first_tts_enqueue',
      'turn_complete',
    ];
    const timer = new VoiceTimer(() => 1, () => undefined);
    timer.start();
    for (const stage of stages) expect(timer.mark(stage)).not.toBeNull();
  });
});
