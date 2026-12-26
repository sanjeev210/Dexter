import { beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({
  listeners: [] as Array<{ plugin: string; event: string; cb: (payload: unknown) => void }>,
  unregister: async (): Promise<void> => undefined,
  invoke: async (_cmd: string, _args?: unknown) => ({ text: '' }),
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

import { onVoicePartial } from './phone';

let unregister: ReturnType<typeof vi.fn<() => Promise<void>>>;

beforeEach(() => {
  native.listeners.length = 0;
  unregister = vi.fn<() => Promise<void>>(async () => undefined);
  native.unregister = unregister;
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
