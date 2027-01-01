import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ Channel: class {}, invoke: async () => ({ state: 'none', done: 0 }) }));
vi.mock('./PhoneVision', () => ({ CAM_CSS: '', openCam: vi.fn() }));
vi.mock('../lib/phone', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/phone')>();
  return { ...actual, onPhone: () => true };
});

import { loadLink } from '../lib/phone';
import { PhoneSettings, type SettingsPage } from './PhoneSettings';

type Props = Parameters<typeof PhoneSettings>[0];
const settings: Props['settings'] = {
  accent: 'dexter', ears: 'browser', lang: 'en-IN', engine: 'browser', browserVoice: '', kokoroVoice: 'bf_emma', ttsEngine: '', ttsVoice: '', rate: 1, model: 'ultron-free',
  replyStyle: 'short', callMe: 'sir', creator: '', autoListen: false, wakeWord: true, wakePhrase: 'Dexter', wakeService: false, sensitivity: 3, pauseMs: 1600, bargeIn: true, look: 'orb', orb: 'neural', theme: 'dark',
};
const quiet: Props['updates'] = { mine: '1.0.8', update: null, step: 'none', percent: 0, error: '', open: false, close: vi.fn(), go: vi.fn(), show: vi.fn(), check: vi.fn() };
const color = (label: string) => ({ label, c: '#f00' });
const html = (page: SettingsPage, more: Partial<Props> = {}, patch: Partial<Props['settings']> = {}) =>
  renderToStaticMarkup(
    <PhoneSettings page={page} onPage={vi.fn()} settings={{ ...settings, ...patch }} update={vi.fn()} onReset={vi.fn()} onLook={vi.fn()}
      accents={{ dexter: color('Dexter red'), neon: color('Neon'), arc: color('Arc'), crimson: color('Crimson'), gold: color('Gold'), emerald: color('Emerald'), violet: color('Violet') }}
      pcVoices={[['bm_george', 'George'], ['bf_emma', 'Emma']]} phoneVoices={[]} link={loadLink()} linked={false} onLink={vi.fn()} onSave={vi.fn()}
      onScan={vi.fn()} onForget={vi.fn()} adhd={null} onAdhd={vi.fn()} supporter={null} onKey={vi.fn()} onSupport={vi.fn()}
      updates={quiet} {...more} />,
  ).replace(/<style>.*?<\/style>/gs, '');

it('shows configurable wake phrase validation honestly', () => {
  const ok = html('voice', { onWakeToggle: vi.fn() }, { wakePhrase: 'Hey Nova' });
  expect(ok).toContain('value="Hey Nova"');
  expect(ok).toContain('Say “Hey Nova” to start');
  expect(ok).toContain('Hands-free wake service');
  const bad = html('voice', { onWakeToggle: vi.fn() }, { wakePhrase: 'A' });
  expect(bad).toContain('role="alert"');
  expect(bad).toContain('Use at least two letters.');
});

it('shows real hands-free service state, errors and Stop', () => {
  const running = html('voice', { wake: { running: true, paused: true, phrase: 'Hey Nova', lang: 'en-IN', error: '' }, onWakeToggle: vi.fn(), onWakeStop: vi.fn() });
  expect(running).toContain('Listens while switched on with a visible notification and Stop.');
  expect(running).toContain('Listening for “Hey Nova” · paused.');
  expect(running).toContain('Stop hands-free');
  const failed = html('voice', { wake: { running: false, paused: false, phrase: 'Hey Nova', lang: 'en-IN', error: 'Microphone permission denied.' }, onWakeToggle: vi.fn() });
  expect(failed).toContain('Microphone permission denied.');
  expect(failed).not.toContain('Stop hands-free');
});

it('explains screen sharing consent, protected apps and capture state', () => {
  const off = html('talk', { screen: { sharing: false, pending: false, error: '' }, onScreenToggle: vi.fn() });
  expect(off).toContain('Android asks for permission first.');
  expect(off).toContain('Share my screen with Dexter');
  const sharing = html('talk', { screen: { sharing: true, pending: false, error: '' }, screenMessage: 'Captured 640×480 for your next question.', onScreenToggle: vi.fn(), onScreenLook: vi.fn(), onScreenStop: vi.fn() });
  expect(sharing).toContain('Screen sharing is on. Protected apps may appear black');
  expect(sharing).toContain('Look at my screen');
  expect(sharing).toContain('Stop sharing');
  expect(sharing).toContain('Captured 640×480 for your next question.');
  const pending = html('talk', { screen: { sharing: false, pending: true, error: '' }, onScreenToggle: vi.fn() });
  expect(pending).toContain('Waiting for Android');
  const blocked = html('talk', { screen: { sharing: false, pending: false, error: 'Screen sharing permission was not granted.' }, onScreenToggle: vi.fn() });
  expect(blocked).toContain('Screen sharing permission was not granted.');
});
