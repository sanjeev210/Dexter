import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({
  listeners: [] as Array<{ plugin: string; event: string; cb: (payload: unknown) => void }>,
  unregister: async (): Promise<void> => undefined,
  invoke: async (_cmd: string, _args?: unknown): Promise<unknown> => ({ text: '' }),
}));

vi.mock('@tauri-apps/api/core', () => ({
  Channel: class {
    onmessage = (_: unknown) => {};
  },
  invoke: (cmd: string, args?: unknown) => native.invoke(cmd, args),
  addPluginListener: async (plugin: string, event: string, cb: (payload: unknown) => void) => {
    native.listeners.push({ plugin, event, cb });
    return { plugin, event, channelId: 1, unregister: () => native.unregister() };
  },
}));

import {
  LISTEN_TIMEOUT_MS,
  listAndroidEngines,
  listAndroidVoices,
  listenOnce,
  onVoicePartial,
  onVoiceSpeechEnd,
  onVoiceTtsAudio,
  onVoiceTtsStart,
  setAndroidVoice,
  speakNative,
} from './phone';

let unregister: ReturnType<typeof vi.fn<() => Promise<void>>>;

beforeEach(() => {
  native.listeners.length = 0;
  unregister = vi.fn<() => Promise<void>>(async () => undefined);
  native.unregister = unregister;
  native.invoke = async () => ({ text: '' });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('onVoicePartial', () => {
  it('registers the Android partial listener and forwards trimmed text', async () => {
    const heard: string[] = [];
    const off = await onVoicePartial((text) => heard.push(text));

    expect(native.listeners).toHaveLength(1);
    expect(native.listeners[0]).toMatchObject({ plugin: 'ultronvoice', event: 'partial' });

    const cb = native.listeners[0].cb;
    cb({ text: '  open the ' });
    cb({ text: '   ' });
    cb({ text: 42 });
    cb(null);
    expect(heard).toEqual(['open the']);

    off();
    expect(unregister).toHaveBeenCalledTimes(1);
    cb({ text: 'late words' });
    expect(heard).toEqual(['open the']);
  });
});

describe('Android TTS bridge', () => {
  it('registers speech and TTS timing listeners and unregisters them', async () => {
    const ends: number[] = [];
    const starts: string[] = [];
    const audio: Array<[string, number]> = [];
    const offEnd = await onVoiceSpeechEnd(() => ends.push(1));
    const offStart = await onVoiceTtsStart((id) => starts.push(id));
    const offAudio = await onVoiceTtsAudio((id, bytes) => audio.push([id, bytes]));
    expect(native.listeners.map((l) => l.event)).toEqual(['speechEnd', 'ttsStart', 'ttsAudio']);

    native.listeners[0].cb({});
    native.listeners[1].cb({ id: 'u1' });
    native.listeners[2].cb({ id: 'u1', bytes: 2048 });
    native.listeners[2].cb({ id: 'u1', bytes: 0 });
    expect(ends).toHaveLength(1);
    expect(starts).toEqual(['u1']);
    expect(audio).toEqual([['u1', 2048]]);

    offEnd();
    offStart();
    offAudio();
    native.listeners[0].cb({});
    expect(ends).toHaveLength(1);
    expect(unregister).toHaveBeenCalledTimes(3);
  });

  it('lists engines, voices and applies a persisted voice choice', async () => {
    const calls: Array<[string, unknown]> = [];
    native.invoke = async (cmd, args) => {
      calls.push([cmd, args]);
      if (cmd === 'plugin:ultronvoice|listEngines') {
        return { engines: [{ id: 'com.google.android.tts', label: 'Google', default: true }], engine: 'com.google.android.tts', ready: true };
      }
      if (cmd === 'plugin:ultronvoice|listVoices') {
        return { voices: [{ id: 'en-in-x-end-local', name: 'en-in-x-end-local', locale: 'en-IN', compatible: true, installed: true }], ready: true };
      }
      return { ready: true, voice: 'en-in-x-end-local', engine: 'com.google.android.tts' };
    };

    expect((await listAndroidEngines()).engines[0].id).toBe('com.google.android.tts');
    expect((await listAndroidVoices('en-IN')).voices[0].id).toBe('en-in-x-end-local');
    expect((await setAndroidVoice({ engine: 'com.google.android.tts', voice: 'en-in-x-end-local', lang: 'en-IN', male: true })).voice).toBe(
      'en-in-x-end-local',
    );
    expect(calls).toEqual([
      ['plugin:ultronvoice|listEngines', undefined],
      ['plugin:ultronvoice|listVoices', { lang: 'en-IN' }],
      [
        'plugin:ultronvoice|setVoice',
        { engine: 'com.google.android.tts', voice: 'en-in-x-end-local', lang: 'en-IN', male: true },
      ],
    ]);
  });

  it('passes explicit voice and engine to speak only when selected', async () => {
    const args: unknown[] = [];
    native.invoke = async (_cmd, a) => {
      args.push(a);
      return undefined;
    };
    await speakNative('hello', 'en-IN', true, 1, {});
    expect(args[0]).toEqual({ text: 'hello', lang: 'en-IN', male: true, rate: 1 });
    await speakNative('hello', 'en-IN', true, 1, { voice: 'en-in-x-end-local' });
    expect(args[1]).toEqual({ text: 'hello', lang: 'en-IN', male: true, rate: 1, voice: 'en-in-x-end-local' });
  });
});

describe('listenOnce', () => {
  it('returns the recognized text and clears its timeout', async () => {
    vi.useFakeTimers();
    const calls: string[] = [];
    native.invoke = async (cmd) => {
      calls.push(cmd);
      return { text: 'open clock' };
    };

    await expect(listenOnce('en-US')).resolves.toBe('open clock');
    await vi.advanceTimersByTimeAsync(LISTEN_TIMEOUT_MS);
    expect(calls).toEqual(['plugin:ultronvoice|listen']);
  });

  it('cancels a hung listen on timeout and resolves empty', async () => {
    vi.useFakeTimers();
    const calls: string[] = [];
    native.invoke = async (cmd) => {
      calls.push(cmd);
      if (cmd === 'plugin:ultronvoice|listen') return new Promise(() => {});
      return undefined;
    };

    const pending = listenOnce('en-US', 1000);
    await vi.advanceTimersByTimeAsync(1000);
    await expect(pending).resolves.toBe('');
    expect(calls).toEqual(['plugin:ultronvoice|listen', 'plugin:ultronvoice|stop']);
  });
});

import {
  captureScreen,
  normalizeScreenCapture,
  normalizeScreenStatus,
  normalizeWakeStatus,
  onScreenStatus,
  onWakeStatus,
  onWakeWord,
  pauseWakeWord,
  resumeWakeWord,
  screenShareStatus,
  setWakeWordPhrase,
  startScreenShare,
  startWakeWord,
  stopScreenShare,
  stopWakeWord,
  wakeWordStatus,
} from './phone';

describe('hands-free wake-word bridge', () => {
  it('normalizes status payloads with safe defaults', () => {
    expect(normalizeWakeStatus(null)).toEqual({ running: false, paused: false, phrase: '', lang: '', error: '' });
    expect(normalizeWakeStatus({ running: true, paused: 'yes', phrase: 'Hey Nova', error: 3 })).toEqual({
      running: true,
      paused: false,
      phrase: 'Hey Nova',
      lang: '',
      error: '',
    });
  });

  it('invokes start/stop/pause/resume/status/setPhrase with the exact names and arguments', async () => {
    const calls: Array<[string, unknown]> = [];
    native.invoke = async (cmd, args) => {
      calls.push([cmd, args]);
      return { running: true, paused: false, phrase: 'Hey Nova', lang: 'en-IN', error: '' };
    };
    await startWakeWord('Hey Nova', 'en-IN');
    await pauseWakeWord();
    await resumeWakeWord();
    await setWakeWordPhrase('Hey Nova');
    await wakeWordStatus();
    await stopWakeWord();
    expect(calls).toEqual([
      ['plugin:ultronwake|start', { phrase: 'Hey Nova', lang: 'en-IN' }],
      ['plugin:ultronwake|pause', undefined],
      ['plugin:ultronwake|resume', undefined],
      ['plugin:ultronwake|setPhrase', { phrase: 'Hey Nova' }],
      ['plugin:ultronwake|status', undefined],
      ['plugin:ultronwake|stop', undefined],
    ]);
  });

  it('subscribes to wake events and status, then unregisters', async () => {
    const offUnregister = vi.fn<() => Promise<void>>(async () => undefined);
    native.unregister = offUnregister;
    const wakes: Array<[string, string]> = [];
    const statuses: Array<{ running: boolean; paused: boolean; phrase: string }> = [];
    const offWake = await onWakeWord((raw, command) => wakes.push([raw, command]));
    const offStatus = await onWakeStatus((s) => statuses.push(s));
    expect(native.listeners.map((l) => [l.plugin, l.event])).toEqual([
      ['ultronwake', 'wake'],
      ['ultronwake', 'status'],
    ]);
    native.listeners[0].cb({ raw: 'Hey Nova open camera', command: 'open camera' });
    native.listeners[0].cb({ raw: 42, command: 42 });
    native.listeners[1].cb({ running: true, paused: true, phrase: 'Hey Nova', lang: 'en-IN', error: '' });
    expect(wakes).toEqual([
      ['Hey Nova open camera', 'open camera'],
      ['', ''],
    ]);
    expect(statuses).toEqual([{ running: true, paused: true, phrase: 'Hey Nova', lang: 'en-IN', error: '' }]);
    offWake();
    offStatus();
    native.listeners[0].cb({ raw: 'late', command: 'late' });
    expect(wakes).toHaveLength(2);
    expect(offUnregister).toHaveBeenCalledTimes(2);
  });
});

describe('screen sharing bridge', () => {
  it('normalizes screen status and capture payloads', () => {
    expect(normalizeScreenStatus({ sharing: true, pending: false, error: 'no' })).toEqual({ sharing: true, pending: false, error: 'no' });
    expect(normalizeScreenStatus(undefined)).toEqual({ sharing: false, pending: false, error: '' });
    expect(normalizeScreenCapture({ ok: true, dataUrl: 'data:image/jpeg;base64,AA', width: 640, height: 480, blank: false, message: 'ok' })).toEqual({
      ok: true,
      dataUrl: 'data:image/jpeg;base64,AA',
      width: 640,
      height: 480,
      blank: false,
      message: 'ok',
    });
    expect(normalizeScreenCapture({ ok: true, blank: true, width: 'bad' })).toEqual({
      ok: true,
      dataUrl: '',
      width: 0,
      height: 0,
      blank: true,
      message: '',
    });
  });

  it('invokes start/stop/status/capture and forwards screen status events', async () => {
    const calls: Array<[string, unknown]> = [];
    native.invoke = async (cmd, args) => {
      calls.push([cmd, args]);
      if (cmd === 'plugin:ultronscreen|capture') return { ok: false, blank: true, message: 'black screen' };
      return { sharing: true, pending: false, error: '' };
    };
    await startScreenShare();
    await screenShareStatus();
    expect(await captureScreen()).toEqual({ ok: false, dataUrl: '', width: 0, height: 0, blank: true, message: 'black screen' });
    await stopScreenShare();
    expect(calls).toEqual([
      ['plugin:ultronscreen|start', undefined],
      ['plugin:ultronscreen|status', undefined],
      ['plugin:ultronscreen|capture', undefined],
      ['plugin:ultronscreen|stop', undefined],
    ]);

    const states: unknown[] = [];
    const off = await onScreenStatus((s) => states.push(s));
    expect(native.listeners[0]).toMatchObject({ plugin: 'ultronscreen', event: 'status' });
    native.listeners[0].cb({ sharing: false, pending: true, error: 'waiting' });
    expect(states).toEqual([{ sharing: false, pending: true, error: 'waiting' }]);
    off();
  });
});
