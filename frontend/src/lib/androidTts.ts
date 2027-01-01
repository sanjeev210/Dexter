/**
 * Pure helpers for the phone's own Android text-to-speech.
 *
 * The native VoicePlugin enumerates installed TTS engines and voices, persists
 * the chosen engine/voice in SharedPreferences, and falls back safely when a
 * saved choice disappears. These helpers keep the Settings screen honest:
 * only usable, language-compatible voices are offered, and fallback/engine
 * status is described from what the plugin actually reported.
 */

export type AndroidTtsEngine = {
  id: string;
  label: string;
  default: boolean;
};

export type AndroidTtsVoice = {
  id: string;
  name: string;
  locale: string; // BCP-47 tag from Android, e.g. en-IN
  language: string; // ISO-3 from Android, e.g. eng
  country: string; // ISO-3 from Android, e.g. IND
  quality: number; // Android TextToSpeech QUALITY_* (100..500)
  network: boolean; // requires a network connection
  installed: boolean; // voice data is installed offline
  male: boolean;
  gender: 'male' | 'female' | 'unknown';
  compatible: boolean;
  localeMatch: boolean;
};

export type AndroidEngineList = {
  engines: AndroidTtsEngine[];
  defaultEngine: string;
  engine: string;
  preferredEngine: string;
  engineFallback: boolean;
  ready: boolean;
};

export type AndroidVoiceList = {
  ready: boolean;
  engine: string;
  preferredEngine: string;
  engineFallback: boolean;
  preferredVoice: string;
  selected: string;
  fallback: boolean;
  voices: AndroidTtsVoice[];
};

export type AndroidVoiceChoice = {
  ready: boolean;
  engine: string;
  preferredEngine: string;
  engineFallback: boolean;
  voice: string;
  preferredVoice: string;
  fallback: boolean;
};

export type AndroidTtsChoice = { engine?: string; voice?: string; lang?: string; male?: boolean };

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);
const bool = (v: unknown, fallback = false): boolean => (typeof v === 'boolean' ? v : fallback);
const num = (v: unknown, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

function objects(v: unknown): Record<string, unknown>[] {
  return Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object') : [];
}

export function normalizeEngineList(raw: unknown): AndroidEngineList {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const engines: AndroidTtsEngine[] = objects(r.engines)
    .map((e) => ({ id: str(e.id), label: str(e.label), default: bool(e.default) }))
    .filter((e) => e.id !== '');
  return {
    engines,
    defaultEngine: str(r.defaultEngine),
    engine: str(r.engine),
    preferredEngine: str(r.preferredEngine),
    engineFallback: bool(r.engineFallback),
    ready: bool(r.ready),
  };
}

export function normalizeVoiceList(raw: unknown): AndroidVoiceList {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const voices: AndroidTtsVoice[] = objects(r.voices)
    .map((v) => {
      const gender = v.gender === 'male' || v.gender === 'female' ? v.gender : 'unknown';
      return {
        id: str(v.id),
        name: str(v.name),
        locale: str(v.locale),
        language: str(v.language),
        country: str(v.country),
        quality: num(v.quality),
        network: bool(v.network),
        installed: bool(v.installed),
        male: bool(v.male),
        gender: gender as AndroidTtsVoice['gender'],
        compatible: bool(v.compatible),
        localeMatch: bool(v.localeMatch),
      };
    })
    .filter((v) => v.id !== '');
  return {
    ready: bool(r.ready),
    engine: str(r.engine),
    preferredEngine: str(r.preferredEngine),
    engineFallback: bool(r.engineFallback),
    preferredVoice: str(r.preferredVoice),
    selected: str(r.selected),
    fallback: bool(r.fallback),
    voices,
  };
}

export function normalizeVoiceChoice(raw: unknown): AndroidVoiceChoice {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    ready: bool(r.ready),
    engine: str(r.engine),
    preferredEngine: str(r.preferredEngine),
    engineFallback: bool(r.engineFallback),
    voice: str(r.voice),
    preferredVoice: str(r.preferredVoice),
    fallback: bool(r.fallback),
  };
}

export function normalizeLocale(tag: string): string {
  return tag.trim().replace(/_/g, '-').toLowerCase();
}

export function languageOf(tag: string): string {
  return normalizeLocale(tag).split('-')[0] ?? '';
}

/** Does a voice speak the language of `tag`? The plugin's `compatible` is authoritative. */
export function voiceMatchesLanguage(v: Pick<AndroidTtsVoice, 'locale' | 'compatible'>, tag: string): boolean {
  const want = languageOf(tag);
  if (!want) return true;
  const have = languageOf(v.locale);
  if (have) return have === want;
  return v.compatible;
}

/** Same accent/country as well as language, e.g. en-IN vs en-GB. */
export function voiceMatchesAccent(
  v: Pick<AndroidTtsVoice, 'locale' | 'localeMatch'>,
  tag: string,
): boolean {
  const want = normalizeLocale(tag);
  if (!want) return true;
  const have = normalizeLocale(v.locale);
  return have ? have === want : v.localeMatch;
}

/** A voice can be spoken offline when installed, or online while the network voice is reachable. */
export function voiceUsable(v: Pick<AndroidTtsVoice, 'installed' | 'network'>): boolean {
  return v.installed || v.network;
}

/** Voices that Settings may offer: compatible, usable, accent match first, offline, natural, then name. */
export function selectableVoices(voices: readonly AndroidTtsVoice[], langTag: string): AndroidTtsVoice[] {
  return voices
    .filter((v) => v.compatible && voiceUsable(v) && voiceMatchesLanguage(v, langTag))
    .slice()
    .sort(
      (a, b) =>
        Number(voiceMatchesAccent(b, langTag)) - Number(voiceMatchesAccent(a, langTag)) ||
        Number(a.network) - Number(b.network) ||
        b.quality - a.quality ||
        a.name.localeCompare(b.name),
    );
}

/** Android quality constants mapped to plain wording. */
export function qualityLabel(quality: number): 'Natural' | 'Standard' | 'Basic' {
  if (quality >= 400) return 'Natural';
  if (quality >= 300) return 'Standard';
  return 'Basic';
}

export function isNaturalVoice(v: Pick<AndroidTtsVoice, 'quality'>): boolean {
  return v.quality >= 400;
}

export function genderLabel(v: Pick<AndroidTtsVoice, 'gender'>): 'Male' | 'Female' | '' {
  return v.gender === 'male' ? 'Male' : v.gender === 'female' ? 'Female' : '';
}

const LOCALE_NAMES: Record<string, string> = {
  'en-in': 'English (India)',
  'en-gb': 'English (UK)',
  'en-us': 'English (US)',
  'hi-in': 'Hindi (India)',
  'pt-br': 'Português (Brasil)',
};

export function localeLabel(locale: string): string {
  const tag = normalizeLocale(locale);
  return LOCALE_NAMES[tag] ?? (locale.trim() ? locale : 'Unknown language');
}

/** One voice row: name, accent, gender, quality and whether it needs the internet. */
export function voiceLabel(v: AndroidTtsVoice): string {
  const bits = [localeLabel(v.locale), genderLabel(v), qualityLabel(v.quality), v.network ? 'Online' : 'On this phone'];
  return `${v.name} · ${bits.filter(Boolean).join(' · ')}`;
}

/** Honest status for Settings after the plugin reports what it actually selected. */
export function ttsStatusText(
  list: AndroidVoiceList | null,
  engines: readonly AndroidTtsEngine[] = [],
): string {
  if (!list) return 'Checking phone voices…';
  if (!list.ready) return 'Phone voice is not ready yet.';
  const engineName = (id: string) => engines.find((e) => e.id === id)?.label || id || 'default engine';
  if (list.engineFallback) {
    return `Saved engine is unavailable. Using ${engineName(list.engine)}.`;
  }
  if (list.fallback) {
    return list.selected
      ? `Saved voice is unavailable. Using ${list.selected}.`
      : 'Saved voice is unavailable. Using the best matching voice.';
  }
  if (list.preferredVoice && list.selected && list.preferredVoice !== list.selected) {
    return `Using ${list.selected} instead of ${list.preferredVoice}.`;
  }
  if (list.selected) return `Using ${list.selected}.`;
  return 'Automatic — Android picks the best matching voice.';
}

/** A short spoken sample in the language being configured. */
export function ttsSampleText(lang: string): string {
  const base = languageOf(lang);
  if (base === 'hi') return 'नमस्ते, मैं डेक्सटर हूँ। मेरी आवाज़ कैसी लग रही है?';
  if (base === 'pt') return 'Olá, eu sou o Dexter. Como está a minha voz?';
  return 'Hello, I am Dexter. This is how I sound.';
}
