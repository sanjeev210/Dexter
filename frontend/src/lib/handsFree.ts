export type AutoStartMicInput = {
  autoListen: boolean;
  tourOpen: boolean;
  onPhone: boolean;
  alreadyAttempted: boolean;
  micActive: boolean;
};

/**
 * Decide whether the HUD should automatically open the microphone on mount or
 * when returning from the onboarding tour. Uses `alreadyAttempted` so a manual
 * mute/stop by the user is respected for the rest of the session.
 */
export function shouldAutoStartMic({
  autoListen,
  tourOpen,
  onPhone,
  alreadyAttempted,
  micActive,
}: AutoStartMicInput): boolean {
  if (!autoListen) return false;
  if (tourOpen || onPhone || alreadyAttempted || micActive) return false;
  return true;
}

export const DEFAULT_WAKE_PHRASE = 'Dexter';
export const MAX_WAKE_PHRASE_LENGTH = 40;

/** Canonical wake phrase stored in Settings and handed to the Android service. */
export function normalizeWakePhrase(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

/** Why a phrase cannot be used, or null when it is valid. */
export function wakePhraseError(raw: string): string | null {
  const phrase = normalizeWakePhrase(raw);
  if (!phrase) return 'Enter a wake phrase, for example “Dexter”.';
  if (phrase.length < 2) return 'Use at least two letters.';
  if (phrase.length > MAX_WAKE_PHRASE_LENGTH) return `Keep it under ${MAX_WAKE_PHRASE_LENGTH} characters.`;
  if (!/\p{L}/u.test(phrase)) return 'Include at least one letter.';
  if (/[<>{}[\]\\|`~^$*_=+/]/.test(phrase)) return 'Use letters, numbers, spaces, apostrophes or hyphens only.';
  if (phrase.split(/\s+/).length > 5) return 'Use five words or fewer.';
  return null;
}

// Common ways Android's recognizer writes "Dexter" (kept in step with WakeWordRules.kt).
const DEXTER_ALIASES = [
  'dexter', 'dextars', 'dester', 'destra', 'dexster', 'deckster', 'dextron', 'dex ter', 'de ster', 'deck star',
  'डेक्सटर', 'डेक्स्टर',
];

function phrasePattern(phrase: string): string {
  const clean = normalizeWakePhrase(phrase) || DEFAULT_WAKE_PHRASE;
  if (clean.toLowerCase() === DEFAULT_WAKE_PHRASE.toLowerCase()) {
    return DEXTER_ALIASES.map((a) => a.split(' ').map(escapeRegExp).join('\\s+')).join('|');
  }
  return clean.split(/\s+/).map(escapeRegExp).join('\\s+');
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Find the wake phrase in what was heard and return the command that follows it,
 * or null when the phrase was not said. The English and Devanagari default
 * aliases cover the recognizer's usual mishearings of "Dexter".
 */
export function stripWakePhrase(said: string, phrase = DEFAULT_WAKE_PHRASE): string | null {
  const re = new RegExp(`(^|[^\\p{L}\\p{N}])(${phrasePattern(phrase)})(?=$|[^\\p{L}\\p{N}])`, 'iu');
  const m = re.exec(said);
  if (!m) return null;
  const rest = said.slice(m.index + m[0].length).replace(/^[\s,.!?;:—–-]+/u, '').trim();
  return rest || 'Yes?';
}

/** Does this sentence contain the configured wake phrase? */
export function hasWakePhrase(said: string, phrase = DEFAULT_WAKE_PHRASE): boolean {
  return stripWakePhrase(said, phrase) !== null;
}

/**
 * Standby hint shown in the empty transcript area so new users know how to
 * talk either by hotkey/orb or with Hands-free enabled.
 */
export function transcriptStandbyHint(autoListen: boolean, wakeWord: boolean, phrase = DEFAULT_WAKE_PHRASE): string {
  const wake = normalizeWakePhrase(phrase) || DEFAULT_WAKE_PHRASE;
  if (autoListen) {
    return wakeWord
      ? `Hands-free is on — say “${wake}”, then speak. You can also press Space or type below.`
      : 'Hands-free is on — speak anytime without pressing Space. You can also type below.';
  }
  return 'Press Space, tap the core, or enable Hands-free to speak. You can also type below.';
}
