import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ Channel: class {}, invoke: async () => ({ state: 'none', done: 0 }) }));
vi.mock('./PhoneVision', () => ({ CAM_CSS: '', openCam: vi.fn() }));
vi.mock('../lib/phone', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/phone')>();
  return { ...actual, onPhone: () => true };
});

const tts = vi.hoisted(() => ({
  engines: [
    { id: 'com.google.android.tts', label: 'Google Speech Services', default: true },
    { id: 'org.example.tts', label: 'Example TTS', default: false },
  ],
  list: {
    ready: true,
    engine: 'com.google.android.tts',
    preferredEngine: 'com.google.android.tts',
    engineFallback: false,
    preferredVoice: 'en-gb-x-gba-network',
    selected: 'en-gb-x-gba-network',
    fallback: false,
    voices: [],
  },
  voices: [
    {
      id: 'en-gb-x-gba-network',
      name: 'Google UK English Female',
      locale: 'en-GB',
      language: 'eng',
      country: 'GBR',
      quality: 400,
      network: true,
      installed: false,
      male: false,
      gender: 'female' as const,
      compatible: true,
      localeMatch: true,
    },
    {
      id: 'en-in-x-ene-local',
      name: 'Google India English',
      locale: 'en-IN',
      language: 'eng',
      country: 'IND',
      quality: 300,
      network: false,
      installed: true,
      male: true,
      gender: 'male' as const,
      compatible: true,
      localeMatch: false,
    },
  ],
  status: 'Saved voice is unavailable. Using Google UK English Female.',
  loading: false,
  saving: false,
  error: '',
  testing: false,
  refresh: vi.fn(),
  chooseEngine: vi.fn(),
  chooseVoice: vi.fn(),
  chooseAutomatic: vi.fn(),
  testVoice: vi.fn(),
  stopTest: vi.fn(),
}));

vi.mock('../lib/useAndroidTts', () => ({ useAndroidTts: () => tts }));

import { loadLink } from '../lib/phone';
import { PhoneSettings, type SettingsPage } from './PhoneSettings';

type Props = Parameters<typeof PhoneSettings>[0];
const settings: Props['settings'] = {
  accent: 'dexter', ears: 'browser', lang: 'en-IN', engine: 'browser', browserVoice: '', kokoroVoice: 'bf_emma', ttsEngine: 'removed.engine', ttsVoice: 'saved-removed-voice', rate: 1, model: 'ultron-free',
  replyStyle: 'short', callMe: 'sir', creator: '', autoListen: false, wakeWord: true, wakePhrase: 'Dexter', wakeService: false, sensitivity: 3, pauseMs: 1600, bargeIn: true, look: 'orb', orb: 'neural', theme: 'dark',
};
const quiet: Props['updates'] = { mine: '1.0.6', update: null, step: 'none', percent: 0, error: '', open: false, close: vi.fn(), go: vi.fn(), show: vi.fn(), check: vi.fn() };
const color = (label: string) => ({ label, c: '#f00' });
const html = (page: SettingsPage, more: Partial<Props> = {}) =>
  renderToStaticMarkup(
    <PhoneSettings page={page} onPage={vi.fn()} settings={settings} update={vi.fn()} onReset={vi.fn()} onLook={vi.fn()}
      accents={{ dexter: color('Dexter'), neon: color('Neon'), arc: color('Arc'), crimson: color('Crimson'), gold: color('Gold'), emerald: color('Emerald'), violet: color('Violet') }}
      pcVoices={[['bm_george', 'George'], ['bf_emma', 'Emma']]} phoneVoices={[]} link={loadLink()} linked={false} onLink={vi.fn()} onSave={vi.fn()}
      onScan={vi.fn()} onForget={vi.fn()} adhd={null} onAdhd={vi.fn()} supporter={null} onKey={vi.fn()} onSupport={vi.fn()}
      updates={quiet} {...more} />,
  ).replace(/<style>.*?<\/style>/gs, '');

beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k) });
  Object.assign(tts, { loading: false, saving: false, error: '', testing: false, status: 'Saved voice is unavailable. Using Google UK English Female.' });
});

it('shows Android TTS engine and voice choices with saved fallbacks and natural labels', () => {
  const page = html('voice');
  expect(page).toContain('Phone voice (Android TTS)');
  expect(page).toContain('Android engine');
  expect(page).toContain('Automatic (phone default engine)');
  expect(page).toContain('Google Speech Services · default');
  expect(page).toContain('Example TTS');
  expect(page).toContain('Saved: removed.engine');
  expect(page).toContain('Android voice');
  expect(page).toContain('Automatic (best matching voice)');
  expect(page).toContain('Google UK English Female · English (UK) · Female · Natural · Online');
  expect(page).toContain('Google India English · English (India) · Male · Standard · On this phone');
  expect(page).toContain('Saved: saved-removed-voice (unavailable or checking)');
  expect(page).toContain('role="status"');
  expect(page).toContain('Saved voice is unavailable. Using Google UK English Female.');
  expect(page).toContain('Test voice');
  expect(page).toContain('Refresh voices');
  expect(page).toContain('Use best voice');
  expect(page).toContain('If a saved voice is removed, Dexter falls back to the best matching voice.');
});

it('shows loading, error, saving and speaking states honestly', () => {
  tts.error = 'Phone TTS engine is not ready';
  const failed = html('voice');
  expect(failed).toContain('Phone TTS engine is not ready');
  expect(failed).not.toContain('Saved voice is unavailable. Using Google UK English Female.');

  tts.error = '';
  tts.testing = true;
  const testing = html('voice');
  expect(testing).toContain('Speaking…');
  expect(testing).toContain('Stop');
  expect(testing).toMatch(/class="jv-reset" disabled=""/);

  tts.testing = false;
  tts.loading = true;
  expect(html('voice')).toContain('Checking…');
});

it('only offers the Android TTS panel in standalone or phone-voice linked mode', () => {
  const standalone = html('voice', { linked: false });
  expect(standalone).toContain('Phone voice (Android TTS)');

  const linkedKokoro = html('voice', { linked: true, settings: { ...settings, engine: 'kokoro' } });
  expect(linkedKokoro).not.toContain('Phone voice (Android TTS)');
  expect(linkedKokoro).not.toContain('Android engine');

  const linkedPhone = html('voice', { linked: true, settings: { ...settings, engine: 'browser' } });
  expect(linkedPhone).toContain('Phone voice (Android TTS)');
});
