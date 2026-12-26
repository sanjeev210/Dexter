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

import { downloadPiper, LISTEN_TIMEOUT_MS, listenOnce, onPiperProgress, onVoicePartial, piperStatus } from './phone';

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

describe('onPiperProgress', () => {
  it('forwards only valid Piper progress payloads and unregisters', async () => {
    const events: unknown[] = [];
    const off = await onPiperProgress((p) => events.push(p));

    expect(native.listeners).toHaveLength(1);
    expect(native.listeners[0]).toMatchObject({ plugin: 'ultronvoice', event: 'piperProgress' });

    const cb = native.listeners[0].cb;
    cb({ language: 'en', phase: 'download', percent: 5 });
    cb({ language: 'hi', phase: 'ready' });
    cb({ language: 'fr', phase: 'download' });
    cb(null);
    expect(events).toEqual([
      { language: 'en', phase: 'download', percent: 5 },
      { language: 'hi', phase: 'ready' },
    ]);

    off();
    expect(unregister).toHaveBeenCalledTimes(1);
    cb({ language: 'en', phase: 'ready' });
    expect(events).toHaveLength(2);
  });

  it('asks the plugin for offline voice status', async () => {
    const calls: string[] = [];
    native.invoke = async (cmd) => {
      calls.push(cmd);
      return { en: { installed: true }, hi: { installed: false } };
    };
    await expect(piperStatus()).resolves.toEqual({ en: { installed: true }, hi: { installed: false } });
    expect(calls).toEqual(['plugin:ultronvoice|piperStatus']);
  });

  it('asks the plugin to download a chosen offline voice', async () => {
    const calls: Array<{ cmd: string; args: unknown }> = [];
    native.invoke = async (cmd, args) => {
      calls.push({ cmd, args });
    };
    await downloadPiper('hi');
    expect(calls).toEqual([{ cmd: 'plugin:ultronvoice|downloadPiper', args: { lang: 'hi' } }]);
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
