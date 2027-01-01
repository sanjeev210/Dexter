import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ Channel: class {}, invoke: async () => ({ state: 'none', done: 0, lowMemory: false }) }));
vi.mock('./PhoneVision', () => ({ CAM_CSS: '', openCam: vi.fn() }));

import { loadLink } from '../lib/phone';
import { pageBefore, PhoneSettings, type SettingsPage } from './PhoneSettings';
import { GemmaStep } from './PhoneSetup';

type Props = Parameters<typeof PhoneSettings>[0];
const settings: Props['settings'] = {
  accent: 'dexter', ears: 'browser', lang: 'en-IN', engine: 'ultron', browserVoice: '', kokoroVoice: 'bf_emma', ttsEngine: '', ttsVoice: '', rate: 1, model: 'ultron-free',
  replyStyle: 'short', callMe: 'sir', creator: '', autoListen: false, wakeWord: true, wakePhrase: 'Dexter', wakeService: false, sensitivity: 3, pauseMs: 1600, bargeIn: true, look: 'orb', orb: 'neural',
  theme: 'dark',
};
const quiet: Props['updates'] = { mine: '1.0.6', update: null, step: 'none', percent: 0, error: '', open: false, close: vi.fn(), go: vi.fn(), show: vi.fn(), check: vi.fn() };
const color = (label: string) => ({ label, c: '#f00' });
const NV = `nvapi-${'a'.repeat(40)}`;
const html = (page: SettingsPage, more: Partial<Props> = {}) =>
  renderToStaticMarkup(
    <PhoneSettings page={page} onPage={vi.fn()} settings={settings} update={vi.fn()} onReset={vi.fn()} onLook={vi.fn()}
      accents={{ dexter: color('Dexter red'), neon: color('Neon'), arc: color('Arc'), crimson: color('Crimson'), gold: color('Gold'), emerald: color('Emerald'), violet: color('Violet') }}
      pcVoices={[['bm_george', 'George'], ['bf_emma', 'Emma']]} phoneVoices={[]} link={loadLink()} linked={false} onLink={vi.fn()} onSave={vi.fn()}
      onScan={vi.fn()} onForget={vi.fn()} adhd={null} onAdhd={vi.fn()} supporter={null} onKey={vi.fn()} onSupport={vi.fn()}
      updates={quiet} {...more} />,
  ).replace(/<style>.*?<\/style>/gs, '');

beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => kept.set(k, v),
    removeItem: (k: string) => kept.delete(k),
  });
});

it('adds parent routes for the new settings screens', () => {
  expect(pageBefore('models')).toBe('ai');
  expect(pageBefore('downloads')).toBe('ai');
  expect(pageBefore('history')).toBe('talk');
  expect(pageBefore('permissions')).toBe('about');
});

it('offers System, Light and Dark appearance choices and marks the active one', () => {
  const look = html('look', { settings: { ...settings, theme: 'light' } });
  expect(look).toContain('data-theme-option="system"');
  expect(look).toContain('data-theme-option="light"');
  expect(look).toContain('data-theme-option="dark"');
  expect(look).toMatch(/data-theme-option="light"[^>]*aria-pressed="true"/);
  expect(look).toMatch(/data-theme-option="dark"[^>]*aria-pressed="false"/);
  expect(look).toContain('Light');
  expect(look).toContain('Dark');
  expect(look).toContain('System');
  // Existing look and colour controls stay reachable.
  expect(look).toContain('Neural orb');
  expect(look).toContain('aria-label="Violet"');
});

it('shows the real configured models and marks future model features as coming soon', () => {
  const models = html('models', { link: { ...loadLink(), nvidia: NV } });
  expect(models).toContain('NVIDIA');
  expect(models).toContain('nvidia/nemotron-3.5-lightning-30b-a3b');
  expect(models).toContain('Coming soon');
  expect(models).toContain('Phase 3');
  expect(models).toContain('aria-disabled="true"');
  expect(models).not.toContain('role="switch"');
});

it('shows real Gemma download progress and coming-soon rows on Model downloads', () => {
  const downloads = html('downloads');
  expect(downloads).toContain('Gemma');
  expect(downloads).toContain('Download (2.5 GB, on Wi‑Fi)');
  expect(downloads).toContain('Coming soon');
  expect(downloads).toContain('Phase 3');
  const progress = renderToStaticMarkup(
    <GemmaStep link={loadLink()} gemma={{ state: 'loading', done: 0.42, lowMemory: false }} onSave={vi.fn()} />,
  );
  expect(progress).toContain('aria-label="Gemma download"');
  expect(progress).toContain('42%');
  expect(progress).toContain('You can leave Dexter, it goes on.');
});

it('explains real permissions and privacy without fake toggles', () => {
  const privacy = html('permissions');
  for (const text of ['Microphone', 'Camera', 'Accessibility', 'Open Accessibility settings', 'Keystore', 'No analytics', 'Privacy']) {
    expect(privacy).toContain(text);
  }
  expect(privacy).not.toContain('role="switch"');
  expect(privacy).toContain('Full privacy write-up');
});

it('opens the conversation history screen with real lines', () => {
  const history = html('history', {
    log: [
      { role: 'user', text: 'What is my battery?', at: 1_700_000_000_000 },
      { role: 'ultron', text: 'Your battery is at 80%.' },
    ],
  });
  expect(history).toContain('Conversation history');
  expect(history).toContain('What is my battery?');
  expect(history).toContain('Your battery is at 80%.');
  expect(history).toContain('placeholder="Search conversation"');
  expect(html('talk')).toContain('Conversation history');
  expect(html('about')).toContain('Permissions and privacy');
});

it('keeps model library and downloads reachable from AI and keys', () => {
  const ai = html('ai');
  expect(ai).toContain('AI providers');
  expect(ai).toContain('API keys');
  expect(ai).toContain('Model library');
  expect(ai).toContain('Model downloads');
  // Existing provider and key management stays in place.
  expect(ai).toContain('Gemma on this phone');
  expect(ai).toContain('Another AI');
});
