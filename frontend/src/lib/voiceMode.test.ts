import { describe, expect, it } from 'vitest';
import {
  applyVoiceCommand,
  clearOneShot,
  DEFAULT_VOICE_MODE,
  effectiveLanguage,
  explainHindiPrompt,
  HINDI_VOICE_MISSING_MESSAGE,
  initialVoiceMode,
  isHindiVoiceMissing,
  kokoroVoiceFor,
  nativeLocale,
  parseVoiceCommand,
  restoreVoiceMode,
  speechLanguage,
  voiceCommandReply,
  voiceLanguageInstruction,
  type VoiceMode,
} from './voiceMode';

describe('voice mode defaults', () => {
  it('starts in English with a male voice', () => {
    expect(DEFAULT_VOICE_MODE).toEqual({ language: 'en', gender: 'male', oneShotHindi: false });
  });

  it('keeps existing Hindi and gender settings on first run', () => {
    expect(initialVoiceMode({ lang: 'hi-IN', kokoroVoice: 'bm_george' })).toEqual({
      language: 'hi',
      gender: 'male',
      oneShotHindi: false,
    });
    expect(initialVoiceMode({ lang: 'en-IN', kokoroVoice: 'bf_emma' })).toEqual({
      language: 'en',
      gender: 'female',
      oneShotHindi: false,
    });
  });

  it('restores a saved voice mode without restoring a one-shot flag', () => {
    expect(restoreVoiceMode({ language: 'hi', gender: 'female', oneShotHindi: true }, { lang: 'en-IN', kokoroVoice: 'bm_george' })).toEqual({
      language: 'hi',
      gender: 'female',
      oneShotHindi: false,
    });
    expect(restoreVoiceMode(null, { lang: 'en-IN', kokoroVoice: 'bm_george' })).toEqual(DEFAULT_VOICE_MODE);
    expect(restoreVoiceMode({ language: 'fr', gender: 'robot' }, { lang: 'en-IN', kokoroVoice: 'bm_george' })).toEqual(DEFAULT_VOICE_MODE);
  });
});

describe('parseVoiceCommand', () => {
  it.each([
    'explain in Hindi',
    'explain that in Hindi please',
    'Can you explain it in Hindi?',
    'Hindi mein samjhao',
    'Hindi me samjhao',
    'hindi main samjha do',
    'हिंदी में समझाओ',
    'हिन्दी में समझा दो',
  ])('recognises one-shot explain in Hindi: %s', (text) => {
    expect(parseVoiceCommand(text)).toBe('explain-hindi');
  });

  it.each([
    'speak in Hindi',
    'talk in Hindi please',
    'reply in Hindi',
    'switch to Hindi',
    'Hindi mein bolo',
    'hindi me baat karo',
    'हिंदी में बोलो',
    'हिंदी में बात करो',
  ])('recognises persistent Hindi: %s', (text) => {
    expect(parseVoiceCommand(text)).toBe('hindi');
  });

  it.each([
    'speak in English',
    'talk in English please',
    'reply in English',
    'switch to English',
    'English mein bolo',
    'english me baat karo',
    'अंग्रेजी में बोलो',
    'इंग्लिश में बोलो',
  ])('recognises persistent English: %s', (text) => {
    expect(parseVoiceCommand(text)).toBe('english');
  });

  it.each(['male voice', 'use the male voice', 'switch to male voice please', 'male awaaz', 'पुरुष आवाज़'])(
    'recognises a male voice: %s',
    (text) => {
      expect(parseVoiceCommand(text)).toBe('male');
    },
  );

  it.each(['female voice', "use a woman's voice", 'switch to female voice', 'female awaaz', 'महिला आवाज़'])(
    'recognises a female voice: %s',
    (text) => {
      expect(parseVoiceCommand(text)).toBe('female');
    },
  );

  it.each([
    'What does explain in Hindi mean?',
    'how do I change the male voice',
    'open settings',
    'tell me about Hindi cinema',
    'speak louder',
  ])('leaves ordinary questions and commands to the AI: %s', (text) => {
    expect(parseVoiceCommand(text)).toBeNull();
  });
});

describe('voice mode state and instructions', () => {
  it('switches persistent language and resets one-shot mode', () => {
    const oneShot = applyVoiceCommand(DEFAULT_VOICE_MODE, 'explain-hindi');
    expect(oneShot).toEqual({ ...DEFAULT_VOICE_MODE, oneShotHindi: true });
    expect(effectiveLanguage(oneShot)).toBe('hi');
    expect(clearOneShot(oneShot)).toEqual(DEFAULT_VOICE_MODE);
    expect(applyVoiceCommand(oneShot, 'hindi')).toEqual({ ...DEFAULT_VOICE_MODE, language: 'hi' });
    expect(applyVoiceCommand({ ...DEFAULT_VOICE_MODE, language: 'hi' }, 'english')).toEqual(DEFAULT_VOICE_MODE);
  });

  it('changes gender without changing language or one-shot mode', () => {
    expect(applyVoiceCommand(DEFAULT_VOICE_MODE, 'female')).toEqual({ ...DEFAULT_VOICE_MODE, gender: 'female' });
    const oneShot = applyVoiceCommand(DEFAULT_VOICE_MODE, 'explain-hindi');
    expect(applyVoiceCommand(oneShot, 'female')).toEqual({ ...DEFAULT_VOICE_MODE, gender: 'female', oneShotHindi: true });
  });

  it('keeps English as the default reply language even when the user spoke Hindi', () => {
    expect(voiceLanguageInstruction(DEFAULT_VOICE_MODE)).toMatch(/always reply in English/i);
    expect(voiceLanguageInstruction(applyVoiceCommand(DEFAULT_VOICE_MODE, 'hindi'))).toMatch(/Devanagari/);
    expect(voiceLanguageInstruction(applyVoiceCommand(DEFAULT_VOICE_MODE, 'explain-hindi'))).toMatch(/Devanagari/);
  });

  it('includes the previous answer in the explain prompt', () => {
    const prompt = explainHindiPrompt('Dexter opened YouTube Music for you.');
    expect(prompt).toMatch(/simple Hindi/i);
    expect(prompt).toMatch(/Devanagari/);
    expect(prompt).toContain('Dexter opened YouTube Music for you.');
  });

  it('acknowledges commands in the language that is now active', () => {
    const hindi = applyVoiceCommand(DEFAULT_VOICE_MODE, 'hindi');
    expect(voiceCommandReply('hindi', hindi)).toMatch(/[\u0900-\u097f]/);
    const english = applyVoiceCommand(hindi, 'english');
    expect(voiceCommandReply('english', english)).toMatch(/English/);
  });
});

describe('speech voice selection', () => {
  it('uses a Hindi voice when Hindi is the active language or the text is Devanagari', () => {
    expect(speechLanguage(DEFAULT_VOICE_MODE, 'Hello sir.')).toBe('en');
    expect(speechLanguage(DEFAULT_VOICE_MODE, 'नमस्ते सर।')).toBe('hi');
    expect(speechLanguage(applyVoiceCommand(DEFAULT_VOICE_MODE, 'hindi'), 'Camera on.')).toBe('hi');
    expect(speechLanguage(applyVoiceCommand(DEFAULT_VOICE_MODE, 'explain-hindi'), 'The answer.')).toBe('hi');
  });

  it('chooses an Android locale without letting a Hindi setting leak into English mode', () => {
    expect(nativeLocale(DEFAULT_VOICE_MODE, 'Hello', 'en-IN')).toBe('en-IN');
    expect(nativeLocale(applyVoiceCommand(DEFAULT_VOICE_MODE, 'english'), 'Hello', 'hi-IN')).toBe('en-US');
    expect(nativeLocale(applyVoiceCommand(DEFAULT_VOICE_MODE, 'hindi'), 'नमस्ते', 'hi-IN')).toBe('hi-IN');
    expect(nativeLocale(DEFAULT_VOICE_MODE, 'Olá', 'pt-BR')).toBe('pt-BR');
  });

  it('maps language and gender to known Kokoro voices', () => {
    expect(kokoroVoiceFor(DEFAULT_VOICE_MODE, 'am_adam')).toBe('am_adam');
    expect(kokoroVoiceFor({ ...DEFAULT_VOICE_MODE, gender: 'female' }, 'bm_george')).toBe('bf_emma');
    expect(kokoroVoiceFor(applyVoiceCommand(DEFAULT_VOICE_MODE, 'hindi'), 'bm_george')).toBe('hm_omega');
    expect(
      kokoroVoiceFor({ ...applyVoiceCommand(DEFAULT_VOICE_MODE, 'hindi'), gender: 'female' }, 'bm_george'),
    ).toBe('hf_alpha');
    expect(kokoroVoiceFor(DEFAULT_VOICE_MODE, 'bm_george', 'नमस्ते')).toBe('hm_omega');
  });
});

describe('missing Hindi voice data', () => {
  it('recognises the native plugin error and exposes a clear message', () => {
    expect(isHindiVoiceMissing(HINDI_VOICE_MISSING_MESSAGE)).toBe(true);
    expect(isHindiVoiceMissing(new Error('Hindi voice data is not installed'))).toBe(true);
    expect(isHindiVoiceMissing(new Error('Speech timeout'))).toBe(false);
    expect(isHindiVoiceMissing(null)).toBe(false);
    expect(HINDI_VOICE_MISSING_MESSAGE).toMatch(/Hindi voice data/);
    expect(HINDI_VOICE_MISSING_MESSAGE).toMatch(/text-to-speech/i);
  });
});
