import { beforeEach, describe, expect, it, vi } from 'vitest';
import { filterHistory, modelBadge, onPhoneModels } from './phoneUi';
import type { PhoneLink } from './phone';

const base: PhoneLink = {
  address: '',
  key: '',
  cloudBase: 'https://openrouter.ai/api/v1',
  cloudKey: '',
  cloudModel: 'google/gemini-2.5-flash',
  standalone: false,
  nvidia: '',
  openrouter: '',
  google: '',
  claude: '',
  openai: '',
  paid: '',
  off: [],
  gemmaFirst: false,
};
const NV = `nvapi-${'a'.repeat(40)}`;
const OR = `sk-or-${'b'.repeat(40)}`;

beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => kept.set(k, v),
    removeItem: (k: string) => kept.delete(k),
  });
});

describe('onPhoneModels', () => {
  it('lists the real cloud routes in the order Dexter tries them', () => {
    const models = onPhoneModels({ ...base, nvidia: NV, openrouter: OR }, false, {});
    expect(models[0]).toEqual({ provider: 'NVIDIA', model: 'nvidia/nemotron-3.5-lightning-30b-a3b', local: false });
    expect(models.map((m) => m.provider)).toContain('OpenRouter');
  });

  it('places Gemma according to gemmaFirst and keeps it out when not ready', () => {
    const link = { ...base, nvidia: NV, gemmaFirst: true };
    expect(onPhoneModels(link, true, {})[0]).toEqual({ provider: 'Gemma', model: 'Gemma on this phone', local: true });
    const withGemmaLast = onPhoneModels({ ...link, gemmaFirst: false }, true, {});
    expect(withGemmaLast[withGemmaLast.length - 1]?.provider).toBe('Gemma');
    expect(onPhoneModels(link, false, {}).every((m) => !m.local)).toBe(true);
  });

  it('is empty when nothing can answer on the phone', () => {
    expect(onPhoneModels(base, false, {})).toEqual([]);
  });
});

describe('modelBadge', () => {
  it('describes the model answering on the PC when linked', () => {
    expect(modelBadge(base, { linked: true, pcModel: 'ultron-free', pc: {} })).toEqual({
      label: 'Dexter Cloud', detail: 'Via your PC', needsSetup: false,
    });
    expect(modelBadge(base, { linked: true, pcModel: 'qwen3.5:2b', pc: {} })).toEqual({
      label: 'Qwen 3.5 2B', detail: 'On your PC', needsSetup: false,
    });
  });

  it('shows the first real standalone route and its model', () => {
    expect(modelBadge({ ...base, nvidia: NV }, { linked: false, pcModel: 'ultron-free', pc: {} })).toEqual({
      label: 'NVIDIA', detail: 'nvidia/nemotron-3.5-lightning-30b-a3b', needsSetup: false,
    });
    expect(modelBadge({ ...base, gemmaFirst: true }, { linked: false, pcModel: 'ultron-free', gemmaReady: true, pc: {} })).toEqual({
      label: 'Gemma', detail: 'On this phone · private', needsSetup: false,
    });
  });

  it('asks for setup when no model can answer', () => {
    expect(modelBadge(base, { linked: false, pcModel: 'ultron-free', pc: {} })).toEqual({
      label: 'No model yet', detail: 'Tap to set up AI', needsSetup: true,
    });
  });
});

describe('filterHistory', () => {
  const lines = [
    { role: 'user', text: 'Set a timer for 10 minutes' },
    { role: 'ultron', text: 'Timer set for 10 minutes.' },
    { role: 'system', text: 'Memory updated' },
  ];
  it('returns every line for an empty query', () => {
    expect(filterHistory(lines, '   ')).toEqual(lines);
  });
  it('matches message text and role, ignoring case', () => {
    expect(filterHistory(lines, 'TIMER')).toHaveLength(2);
    expect(filterHistory(lines, 'system')).toEqual([lines[2]]);
    expect(filterHistory(lines, 'nothing here')).toEqual([]);
  });
  it('matches the visible role labels You and Dexter', () => {
    expect(filterHistory(lines, 'You')).toEqual([lines[0]]);
    expect(filterHistory(lines, 'Dexter')).toEqual([lines[1]]);
  });
});
