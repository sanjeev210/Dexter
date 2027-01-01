import { describe, expect, it } from 'vitest';
import {
  localeLabel,
  normalizeEngineList,
  normalizeVoiceChoice,
  normalizeVoiceList,
  qualityLabel,
  selectableVoices,
  ttsSampleText,
  ttsStatusText,
  voiceLabel,
  voiceMatchesAccent,
  voiceMatchesLanguage,
  type AndroidTtsVoice,
  type AndroidVoiceList,
} from './androidTts';

const voice = (over: Partial<AndroidTtsVoice> = {}): AndroidTtsVoice => ({
  id: 'en-in-x-end-local',
  name: 'en-in-x-end-local',
  locale: 'en-IN',
  language: 'eng',
  country: 'IND',
  quality: 400,
  network: false,
  installed: true,
  male: true,
  gender: 'male',
  compatible: true,
  localeMatch: true,
  ...over,
});

const list = (over: Partial<AndroidVoiceList> = {}): AndroidVoiceList => ({
  ready: true,
  engine: 'com.google.android.tts',
  preferredEngine: '',
  engineFallback: false,
  preferredVoice: '',
  selected: '',
  fallback: false,
  voices: [],
  ...over,
});

describe('Android TTS payload normalisation', () => {
  it('accepts missing or malformed native responses without throwing', () => {
    expect(normalizeEngineList(null)).toEqual({
      engines: [],
      defaultEngine: '',
      engine: '',
      preferredEngine: '',
      engineFallback: false,
      ready: false,
    });
    expect(normalizeVoiceList({ voices: [null, 4, { id: 'v', quality: 'high', network: 1 }] }).voices).toEqual([
      {
        id: 'v',
        name: '',
        locale: '',
        language: '',
        country: '',
        quality: 0,
        network: false,
        installed: false,
        male: false,
        gender: 'unknown',
        compatible: false,
        localeMatch: false,
      },
    ]);
    expect(normalizeVoiceChoice({ voice: 12, fallback: true })).toMatchObject({ voice: '', fallback: true });
  });
});

describe('Android voice compatibility', () => {
  it('matches language separately from accent', () => {
    const indian = voice();
    const british = voice({ id: 'en-gb-x-gbb-local', name: 'en-gb-x-gbb-local', locale: 'en-GB', country: 'GBR', localeMatch: false });
    const hindi = voice({ id: 'hi-in-x-hid-local', name: 'hi-in-x-hid-local', locale: 'hi-IN', language: 'hin', country: 'IND' });
    expect(voiceMatchesLanguage(indian, 'en-IN')).toBe(true);
    expect(voiceMatchesLanguage(hindi, 'en-IN')).toBe(false);
    expect(voiceMatchesAccent(indian, 'en-IN')).toBe(true);
    expect(voiceMatchesAccent(british, 'en-IN')).toBe(false);
    expect(voiceMatchesAccent(british, 'en_gb')).toBe(true);
  });

  it('offers only usable compatible voices, accent and natural quality first', () => {
    const voices = [
      voice({ id: 'british', name: 'british', locale: 'en-GB', localeMatch: false, quality: 500 }),
      voice({ id: 'online', name: 'online', locale: 'en-IN', network: true, installed: false, quality: 500 }),
      voice({ id: 'standard', name: 'standard', locale: 'en-IN', quality: 300 }),
      voice({ id: 'natural', name: 'natural', locale: 'en-IN', quality: 400 }),
      voice({ id: 'uninstalled', name: 'uninstalled', locale: 'en-IN', installed: false, network: false }),
      voice({ id: 'hindi', name: 'hindi', locale: 'hi-IN', language: 'hin', compatible: false }),
    ];
    expect(selectableVoices(voices, 'en-IN').map((v) => v.id)).toEqual(['natural', 'standard', 'online', 'british']);
  });

  it('labels quality, locale and voice details without inventing genders', () => {
    expect(qualityLabel(500)).toBe('Natural');
    expect(qualityLabel(400)).toBe('Natural');
    expect(qualityLabel(300)).toBe('Standard');
    expect(qualityLabel(100)).toBe('Basic');
    expect(localeLabel('en_IN')).toBe('English (India)');
    expect(localeLabel('xx-YY')).toBe('xx-YY');
    expect(voiceLabel(voice())).toBe('en-in-x-end-local · English (India) · Male · Natural · On this phone');
    expect(voiceLabel(voice({ gender: 'unknown', network: true, installed: false, quality: 200 }))).toBe(
      'en-in-x-end-local · English (India) · Basic · Online',
    );
  });
});

describe('Android TTS status and sample text', () => {
  it('describes automatic, selected, voice fallback and engine fallback states', () => {
    const engines = [{ id: 'com.google.android.tts', label: 'Google Speech Services', default: true }];
    expect(ttsStatusText(null)).toContain('Checking');
    expect(ttsStatusText(list({ ready: false }))).toContain('not ready');
    expect(ttsStatusText(list())).toContain('Automatic');
    expect(ttsStatusText(list({ selected: 'en-in-x-end-local' }))).toContain('Using en-in-x-end-local');
    expect(ttsStatusText(list({ preferredVoice: 'gone', fallback: true, selected: 'en-in-x-end-local' }))).toContain(
      'Using en-in-x-end-local',
    );
    expect(ttsStatusText(list({ preferredVoice: 'gone', fallback: true }))).toContain('best matching voice');
    expect(
      ttsStatusText(list({ preferredEngine: 'missing', engineFallback: true, engine: 'com.google.android.tts' }), engines),
    ).toContain('Using Google Speech Services');
  });

  it('speaks a natural sample in the selected language', () => {
    expect(ttsSampleText('en-IN')).toContain('Dexter');
    expect(ttsSampleText('hi-IN')).toContain('डेक्सटर');
    expect(ttsSampleText('pt-BR')).toContain('Dexter');
  });
});
