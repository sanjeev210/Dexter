import { describe, expect, it } from 'vitest';
import { isPiperProgress, PIPER_MODELS, piperLanguage, piperProgressText, usesPiper } from './piper';

describe('Piper voice metadata', () => {
  it('pins the verified English and Hindi models', () => {
    expect(PIPER_MODELS.en.voice).toBe('en_US-hfc_male-medium');
    expect(PIPER_MODELS.hi.voice).toBe('hi_IN-pratham-medium');
    expect(PIPER_MODELS.en.url).toContain('vits-piper-en_US-hfc_male-medium.tar.bz2');
    expect(PIPER_MODELS.hi.url).toContain('vits-piper-hi_IN-pratham-medium.tar.bz2');
    expect(PIPER_MODELS.en.sha256).toHaveLength(64);
    expect(PIPER_MODELS.hi.sha256).toHaveLength(64);
    expect(PIPER_MODELS.en.bytes).toBeGreaterThan(0);
    expect(PIPER_MODELS.hi.bytes).toBeGreaterThan(0);
  });

  it('maps locales to the supported languages', () => {
    expect(piperLanguage('en-IN')).toBe('en');
    expect(piperLanguage('en_US')).toBe('en');
    expect(piperLanguage('hi-IN')).toBe('hi');
    expect(piperLanguage('HI')).toBe('hi');
    expect(piperLanguage('pt-BR')).toBeNull();
    expect(piperLanguage('')).toBeNull();
  });

  it('uses Piper for male English/Hindi and keeps female on Android fallback', () => {
    expect(usesPiper('en-US', true)).toBe(true);
    expect(usesPiper('hi-IN', true)).toBe(true);
    expect(usesPiper('en-US', false)).toBe(false);
    expect(usesPiper('hi-IN', false)).toBe(false);
    expect(usesPiper('pt-BR', true)).toBe(false);
  });
});

describe('Piper progress', () => {
  it('validates native progress payloads', () => {
    expect(isPiperProgress({ language: 'en', phase: 'download', percent: 10 })).toBe(true);
    expect(isPiperProgress({ language: 'hi', phase: 'error', message: 'no network' })).toBe(true);
    expect(isPiperProgress({ language: 'fr', phase: 'download' })).toBe(false);
    expect(isPiperProgress({ language: 'en', phase: 'bogus' })).toBe(false);
    expect(isPiperProgress(null)).toBe(false);
  });

  it('formats download, prepare, ready and error progress', () => {
    expect(piperProgressText({ language: 'en', phase: 'download', percent: 42.6 })).toBe(
      'Downloading offline English voice… 43%',
    );
    expect(piperProgressText({ language: 'hi', phase: 'download', received: 50, total: 200 })).toBe(
      'Downloading offline Hindi voice… 25%',
    );
    expect(piperProgressText({ language: 'hi', phase: 'extract' })).toBe('Preparing offline Hindi voice…');
    expect(piperProgressText({ language: 'en', phase: 'ready' })).toBe('Offline English voice is ready.');
    expect(piperProgressText({ language: 'hi', phase: 'error', message: 'checksum mismatch' })).toBe(
      "Couldn't use the offline Hindi voice (checksum mismatch); using Android's voice.",
    );
  });
});
