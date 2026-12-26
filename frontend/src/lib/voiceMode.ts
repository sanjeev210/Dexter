/**
 * Voice language and gender commands for the Android HUD.
 *
 * Android TTS does not expose a voice's gender, so the native plugin only
 * selects voices whose names identify a speaker and otherwise falls back to
 * the phone's default voice. This module is the pure command/state layer the
 * page uses: English + male by default, one-shot explain-in-Hindi, persistent
 * speak-in-Hindi/English, and male/female voice switching.
 */

export type VoiceLanguage = 'en' | 'hi';
export type VoiceGender = 'male' | 'female';

export type VoiceMode = {
  language: VoiceLanguage;
  gender: VoiceGender;
  oneShotHindi: boolean;
};

export type VoiceCommand = 'explain-hindi' | 'hindi' | 'english' | 'male' | 'female';

export const DEFAULT_VOICE_MODE: VoiceMode = {
  language: 'en',
  gender: 'male',
  oneShotHindi: false,
};

export const HINDI_VOICE_MISSING_MESSAGE =
  'Hindi voice data is not installed on this phone. Install Hindi in Android text-to-speech settings.';

const VOICE_KEY = 'ultron.voice';

function isVoiceLanguage(value: unknown): value is VoiceLanguage {
  return value === 'en' || value === 'hi';
}

function isVoiceGender(value: unknown): value is VoiceGender {
  return value === 'male' || value === 'female';
}

/** Existing Settings decide the starting voice, while the product default is English + male. */
export function initialVoiceMode(settings: { lang?: string; kokoroVoice?: string }): VoiceMode {
  const language: VoiceLanguage = settings.lang === 'hi-IN' ? 'hi' : 'en';
  const second = settings.kokoroVoice?.[1];
  const gender: VoiceGender = second === 'f' ? 'female' : 'male';
  return { language, gender, oneShotHindi: false };
}

/** Restore the persisted choice; an invalid or missing value falls back to old settings. */
export function restoreVoiceMode(saved: unknown, settings: { lang?: string; kokoroVoice?: string }): VoiceMode {
  if (saved && typeof saved === 'object') {
    const candidate = saved as { language?: unknown; gender?: unknown };
    if (isVoiceLanguage(candidate.language) && isVoiceGender(candidate.gender)) {
      return { language: candidate.language, gender: candidate.gender, oneShotHindi: false };
    }
  }
  return initialVoiceMode(settings);
}

export function voiceStorageKey(): string {
  return VOICE_KEY;
}

function normalizeCommand(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^\p{L}\p{M}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function looksLikeQuestion(normalized: string): boolean {
  if (/^(what|why|how|who|when|where|which)\b/.test(normalized)) return true;
  if (/\b(meaning|means|difference between)\b/.test(normalized)) return true;
  if (/\b(how do i|how can i|how to)\b/.test(normalized)) return true;
  return false;
}

/** Which built-in voice command this sentence is, or null when it belongs to the AI. */
export function parseVoiceCommand(text: string): VoiceCommand | null {
  const raw = text.toLowerCase().replace(/[’']/g, '');
  const s = normalizeCommand(text);
  if (!s || looksLikeQuestion(s)) return null;

  const devaHindi = /(?:हिंदी|हिन्दी|हिनदी|हिंदि|हिन्दि)/.test(raw);
  const devaEnglish = /(?:अंग्रेजी|अंग्रेज़ी|अंग्रेजि|इंग्लिश|इंगलिश|इंग्रजी)/.test(raw);
  const hasHindi = /\bhindi\b/.test(s) || devaHindi;
  const hasEnglish = /\benglish\b/.test(s) || devaEnglish;

  const explainWords =
    /\b(explain|explaining|simplify|simplified|rephrase)\b/.test(s) ||
    /(?:समझाओ|समझाइए|समझाए|समझाये|समझा दो|समझा दीजिए|समझा|बताओ|बताइए|बताएं|बताए|बता दो|बता दीजिए)/.test(raw) ||
    /\b(?:samjhao|samjhaao|samjao|samjho|samjhaiye|samjhado|samjha do|samjha|batao|bata do|bataiye|bata de|batao na)\b/.test(s);

  if (hasHindi && explainWords) return 'explain-hindi';

  const speakWords = /\b(speak|talk|reply|respond|answer|switch|use|say)\b/.test(s);
  const hinglishHindi = /\bhindi\b.*\b(bolo|bol|bolna|baat karo|baat kar|baat kijiye|jawab do|jawab|reply karo|answer karo)\b/.test(s);
  const devaHindiSpeak = devaHindi && /(?:बोलो|बोल|बोलना|बात|जवाब|उत्तर|करो|कीजिए)/.test(raw);
  if (s === 'hindi' || raw.trim() === 'हिंदी' || (hasHindi && (speakWords || hinglishHindi || devaHindiSpeak))) {
    return 'hindi';
  }

  const hinglishEnglish = /\benglish\b.*\b(bolo|bol|bolna|baat karo|baat kar|baat kijiye|jawab do|jawab|reply karo|answer karo)\b/.test(s);
  const devaEnglishSpeak = devaEnglish && /(?:बोलो|बोल|बोलना|बात|जवाब|उत्तर|करो|कीजिए)/.test(raw);
  const englishSpeak = hasEnglish && (speakWords || hinglishEnglish || devaEnglishSpeak);
  if (s === 'english' || raw.trim() === 'अंग्रेजी' || raw.trim() === 'इंग्लिश' || englishSpeak) {
    return 'english';
  }

  const voiceWord = /\b(voice|voices|sound|sounds|awaaz|aawaz|awaz)\b/.test(s);
  const devaVoice = /(?:आवाज़|आवाज|स्वर|वॉइस)/.test(raw);
  const female =
    /\b(female|woman|womans|women|feminine|girl|girls|mahila|aurat|ladki|stree)\b/.test(s) ||
    /(?:महिला|औरत|स्त्री|लड़की|लड़कियों)/.test(raw);
  const male =
    /\b(male|man|mans|men|masculine|boy|boys|purush|aadmi|ladka|ladke)\b/.test(s) ||
    /(?:पुरुष|मर्द|लड़का|लड़के|लड़कों)/.test(raw);
  if ((voiceWord || devaVoice) && female) return 'female';
  if ((voiceWord || devaVoice) && male) return 'male';

  return null;
}

export function applyVoiceCommand(mode: VoiceMode, command: VoiceCommand): VoiceMode {
  switch (command) {
    case 'explain-hindi':
      return { ...mode, oneShotHindi: true };
    case 'hindi':
      return { ...mode, language: 'hi', oneShotHindi: false };
    case 'english':
      return { ...mode, language: 'en', oneShotHindi: false };
    case 'male':
      return { ...mode, gender: 'male' };
    case 'female':
      return { ...mode, gender: 'female' };
  }
}

export function clearOneShot(mode: VoiceMode): VoiceMode {
  return mode.oneShotHindi ? { ...mode, oneShotHindi: false } : mode;
}

export function effectiveLanguage(mode: VoiceMode): VoiceLanguage {
  return mode.oneShotHindi ? 'hi' : mode.language;
}

/** The reply constraint that overrides the older auto-Hindi-when-you-speak-Hindi rule. */
export function voiceLanguageInstruction(mode: VoiceMode): string {
  if (effectiveLanguage(mode) === 'hi') {
    return 'Always reply in simple spoken Hindi written in Devanagari script (keep English tech words in Latin letters).';
  }
  return 'Always reply in English only, whatever language the user speaks earlier, unless the user explicitly asks for Hindi.';
}

/** One-shot explain-in-Hindi carries the previous answer so the model can simplify it. */
export function explainHindiPrompt(previous: string): string {
  return (
    'Explain your previous answer in simple Hindi written in Devanagari script, in two or three short spoken sentences. ' +
    `Previous answer: ${previous.trim()}`
  );
}

export function voiceCommandReply(command: VoiceCommand, mode: VoiceMode): string {
  const hindi = effectiveLanguage(mode) === 'hi';
  switch (command) {
    case 'hindi':
      return 'ठीक है, अब मैं हिंदी में बोलूँगा।';
    case 'english':
      return 'Okay, I’ll speak in English.';
    case 'male':
      return hindi ? 'ठीक है, अब पुरुष की आवाज़ में बोलूँगा।' : 'Okay, I’ll use the male voice.';
    case 'female':
      return hindi ? 'ठीक है, अब महिला की आवाज़ में बोलूँगा।' : 'Okay, I’ll use the female voice.';
    case 'explain-hindi':
      return '';
  }
}

/** Which language the voice should actually speak, taking Devanagari text into account. */
export function speechLanguage(mode: VoiceMode, text: string): VoiceLanguage {
  if (effectiveLanguage(mode) === 'hi') return 'hi';
  const words = text.match(/[\p{L}\p{M}]+/gu) ?? [];
  const deva = words.filter((w) => /[\u0900-\u097f]/.test(w)).length;
  return deva > 0 && deva >= words.length / 3 ? 'hi' : 'en';
}

/** Android Locale tag for the native plugin; a stale Hindi Settings language must not leak into English mode. */
export function nativeLocale(mode: VoiceMode, text: string, configuredLang: string): string {
  if (speechLanguage(mode, text) === 'hi') return 'hi-IN';
  return configuredLang && !/^hi/i.test(configuredLang) ? configuredLang : 'en-US';
}

/** Map the active voice mode to a known Kokoro voice, preserving a matching English choice. */
export function kokoroVoiceFor(mode: VoiceMode, current: string | undefined, text = ''): string {
  if (speechLanguage(mode, text) === 'hi') return mode.gender === 'male' ? 'hm_omega' : 'hf_alpha';
  if (current && /^[ab][mf]_/.test(current) && (current[1] === 'm') === (mode.gender === 'male')) {
    return current;
  }
  return mode.gender === 'male' ? 'bm_george' : 'bf_emma';
}

function errorText(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error && typeof error === 'object') {
    const e = error as { message?: unknown; cause?: unknown };
    if (typeof e.message === 'string') return e.message;
    if (typeof e.cause === 'string') return e.cause;
  }
  return error == null ? '' : String(error);
}

export function isHindiVoiceMissing(error: unknown): boolean {
  return /hindi (?:voice data|voice|tts|text-to-speech)/i.test(errorText(error));
}
