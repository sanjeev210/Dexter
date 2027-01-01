import { describe, expect, it, vi } from 'vitest';
import { VoiceTimer, summarizeVoiceTimings, type VoiceTimingStage } from './voice-metrics';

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
      'speech_end',
      'transcript_final',
      'response_handler',
      'command_decision',
      'first_token',
      'first_tts_enqueue',
      'tts_first_audio',
      'first_audible_playback',
      'turn_complete',
    ];
    const timer = new VoiceTimer(() => 1, () => undefined);
    timer.start();
    for (const stage of stages) expect(timer.mark(stage)).not.toBeNull();
  });
});

describe('summarizeVoiceTimings', () => {
  it('returns null until real samples exist', () => {
    expect(summarizeVoiceTimings([])).toBeNull();
    expect(summarizeVoiceTimings([Number.NaN, -1])).toBeNull();
  });

  it('computes median and nearest-rank p95 from sorted measurements', () => {
    expect(summarizeVoiceTimings([10])).toEqual({ count: 1, median: 10, p95: 10 });
    expect(summarizeVoiceTimings([100, 20, 60, 40, 80])).toEqual({ count: 5, median: 60, p95: 100 });
    expect(summarizeVoiceTimings([10, 20, 30, 40])).toEqual({ count: 4, median: 25, p95: 40 });
    const many = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(summarizeVoiceTimings(many)).toEqual({ count: 100, median: 50.5, p95: 95 });
  });
});
