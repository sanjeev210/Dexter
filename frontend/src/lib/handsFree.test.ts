import { describe, expect, it } from 'vitest';

import { DEFAULT_WAKE_PHRASE, hasWakePhrase, normalizeWakePhrase, shouldAutoStartMic, stripWakePhrase, transcriptStandbyHint, wakePhraseError } from './handsFree';

describe('shouldAutoStartMic', () => {
  const ready = {
    autoListen: true,
    tourOpen: false,
    onPhone: false,
    alreadyAttempted: false,
    micActive: false,
  };

  it('starts the mic when hands-free is enabled and nothing blocks it', () => {
    expect(shouldAutoStartMic(ready)).toBe(true);
  });

  it('stays off when hands-free is disabled', () => {
    expect(shouldAutoStartMic({ ...ready, autoListen: false })).toBe(false);
  });

  it('waits until the onboarding tour is closed', () => {
    expect(shouldAutoStartMic({ ...ready, tourOpen: true })).toBe(false);
  });

  it('does not auto-start on mobile phone view', () => {
    expect(shouldAutoStartMic({ ...ready, onPhone: true })).toBe(false);
  });

  it('does not re-start after the user already stopped it this session', () => {
    expect(shouldAutoStartMic({ ...ready, alreadyAttempted: true })).toBe(false);
  });

  it('skips when the microphone is already active', () => {
    expect(shouldAutoStartMic({ ...ready, micActive: true })).toBe(false);
  });
});

describe('wake phrase helpers', () => {
  it('normalizes and validates a configurable phrase', () => {
    expect(normalizeWakePhrase('  Hey   Dexter  ')).toBe('Hey Dexter');
    expect(wakePhraseError('Dexter')).toBeNull();
    expect(wakePhraseError('Hey Dexter')).toBeNull();
    expect(wakePhraseError('  ')).toMatch(/Enter a wake phrase/);
    expect(wakePhraseError('X')).toMatch(/at least two/);
    expect(wakePhraseError('a'.repeat(41))).toMatch(/under 40/);
    expect(wakePhraseError('<script>')).toMatch(/letters/);
    expect(wakePhraseError('one two three four five six')).toMatch(/five words/);
  });

  it('strips the default phrase and common recognizer mishearings', () => {
    expect(stripWakePhrase('Dexter, open WhatsApp')).toBe('open WhatsApp');
    expect(stripWakePhrase('hey deckster what time is it')).toBe('what time is it');
    expect(stripWakePhrase('डेक्सटर, कैमरा खोलो')).toBe('कैमरा खोलो');
    expect(stripWakePhrase('Dexter')).toBe('Yes?');
    expect(stripWakePhrase('open WhatsApp')).toBeNull();
  });

  it('supports a custom phrase and does not match it inside another word', () => {
    const phrase = 'Hey Nova';
    expect(hasWakePhrase('Hey Nova, call mom', phrase)).toBe(true);
    expect(stripWakePhrase('hey   nova call mom', phrase)).toBe('call mom');
    expect(hasWakePhrase('Hey Novalin call mom', phrase)).toBe(false);
    expect(hasWakePhrase('Dexter call mom', phrase)).toBe(false);
  });

  it('uses the configured phrase in the standby hint', () => {
    expect(DEFAULT_WAKE_PHRASE).toBe('Dexter');
    expect(transcriptStandbyHint(true, true, 'Hey Nova')).toContain('Hey Nova');
  });
});

describe('transcriptStandbyHint', () => {
  it('explains Space and Hands-free when hands-free is off', () => {
    const hint = transcriptStandbyHint(false, false);
    expect(hint).toContain('Space');
    expect(hint).toContain('Hands-free');
  });

  it('tells the user they can speak anytime when hands-free is on without wake word', () => {
    const hint = transcriptStandbyHint(true, false);
    expect(hint).toContain('Hands-free is on');
    expect(hint).toContain('without pressing Space');
  });

  it('reminds the user to say Dexter when wake word is also enabled', () => {
    const hint = transcriptStandbyHint(true, true);
    expect(hint).toContain('Hands-free is on');
    expect(hint).toContain('Dexter');
  });
});
