/**
 * Offline Piper voice metadata and progress messages for the Android app.
 *
 * Models are downloaded on demand at runtime (never bundled in the APK), so
 * these URLs, sizes and checksums are also the source of truth shown to users.
 * The native plugin (PiperModels.kt) carries the same values.
 */

export type PiperLanguage = 'en' | 'hi';
export type PiperPhase = 'download' | 'extract' | 'load' | 'ready' | 'error';

export type PiperProgress = {
  language: PiperLanguage;
  phase: PiperPhase;
  received?: number;
  total?: number;
  percent?: number;
  message?: string;
};

export type PiperNotice = {
  text: string;
  live: boolean;
  canRetry: boolean;
};

export type PiperVoiceState = {
  installed: boolean;
  bytes: number;
  voice: string;
  url: string;
};

export const PIPER_MODELS = {
  en: {
    label: 'English',
    voice: 'en_US-hfc_male-medium',
    archive: 'vits-piper-en_US-hfc_male-medium.tar.bz2',
    url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-piper-en_US-hfc_male-medium.tar.bz2',
    sha256: '76388f84acfca8ba5c0ed1636a26ada14c598abd52e76f110d4756fe326fc5f2',
    bytes: 67_214_049,
  },
  hi: {
    label: 'Hindi',
    voice: 'hi_IN-pratham-medium',
    archive: 'vits-piper-hi_IN-pratham-medium.tar.bz2',
    url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-piper-hi_IN-pratham-medium.tar.bz2',
    sha256: '2084d321e1d2752f2b64ed3012ba27751df01a80da46f52920098cdcb7e35648',
    bytes: 67_238_438,
  },
} as const;

/** Map a configured locale or a voice-mode language to a Piper model language. */
export function piperLanguage(lang: string): PiperLanguage | null {
  const code = lang.trim().toLowerCase().replace(/_/g, '-').split('-')[0];
  return code === 'en' || code === 'hi' ? code : null;
}

/**
 * Piper's shipped models are male. Male English/Hindi use offline Piper by
 * default; female (and other locales) keep using Android TTS as the fallback
 * path, so existing female voice commands still work.
 */
export function usesPiper(lang: string, male: boolean): boolean {
  return male && piperLanguage(lang) !== null;
}

export function isPiperProgress(value: unknown): value is PiperProgress {
  if (!value || typeof value !== 'object') return false;
  const p = value as Partial<PiperProgress>;
  return (
    (p.language === 'en' || p.language === 'hi') &&
    (p.phase === 'download' || p.phase === 'extract' || p.phase === 'load' || p.phase === 'ready' || p.phase === 'error')
  );
}

export function piperProgressText(p: PiperProgress): string {
  const model = PIPER_MODELS[p.language];
  if (p.phase === 'download') {
    const pct =
      typeof p.percent === 'number'
        ? Math.max(0, Math.min(100, Math.round(p.percent)))
        : p.total
          ? Math.max(0, Math.min(100, Math.round((100 * (p.received ?? 0)) / p.total)))
          : 0;
    return `Downloading offline ${model.label} voice… ${pct}%`;
  }
  if (p.phase === 'extract') return `Preparing offline ${model.label} voice…`;
  if (p.phase === 'load') return `Loading offline ${model.label} voice…`;
  if (p.phase === 'ready') return `Offline ${model.label} voice is ready.`;
  const reason = p.message ? ` (${p.message})` : '';
  return `Couldn't use the offline ${model.label} voice${reason}; using Android's voice.`;
}

/** What to show in the HUD while Piper prepares or after it fails. */
export function piperNotice(p: PiperProgress): PiperNotice {
  return {
    text: piperProgressText(p),
    live: p.phase === 'download' || p.phase === 'extract' || p.phase === 'load',
    canRetry: p.phase === 'error',
  };
}
