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
