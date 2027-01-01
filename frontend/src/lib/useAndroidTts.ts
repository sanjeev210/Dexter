/**
 * Settings state for Android's own text-to-speech: lists installed engines and
 * language-compatible voices through the native VoicePlugin, applies and
 * persists the user's choice, and reports honest fallback/status text.
 *
 * The native plugin is the source of truth for what is actually selected after
 * a restart; this hook mirrors it into Settings and keeps the two in sync.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  selectableVoices,
  ttsSampleText,
  ttsStatusText,
  type AndroidTtsEngine,
  type AndroidVoiceList,
} from './androidTts';
import { listAndroidEngines, listAndroidVoices, setAndroidVoice, speakNative, stopNative } from './phone';

export type AndroidTtsOptions = {
  enabled: boolean;
  engine: string;
  voice: string;
  lang: string;
  male: boolean;
  rate: number;
  onChange: (patch: { ttsEngine?: string; ttsVoice?: string }) => void;
};

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e || 'Phone voice failed'));

export function useAndroidTts(opts: AndroidTtsOptions) {
  const latest = useRef(opts);
  latest.current = opts;
  const { enabled, lang } = opts;
  const alive = useRef(true);
  const seq = useRef(0);
  const testingRef = useRef(false);
  const [engines, setEngines] = useState<AndroidTtsEngine[]>([]);
  const [list, setList] = useState<AndroidVoiceList | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [testing, setTesting] = useState(false);

  const load = useCallback(async () => {
    const o = latest.current;
    if (!o.enabled) return;
    const id = ++seq.current;
    setLoading(true);
    try {
      const [eng, voices] = await Promise.all([listAndroidEngines(), listAndroidVoices(o.lang)]);
      if (!alive.current || id !== seq.current) return;
      setEngines(eng.engines);
      setList(voices);
      setError('');
    } catch (e) {
      if (alive.current && id === seq.current) setError(message(e));
    } finally {
      if (alive.current && id === seq.current) {
        setLoading(false);
        setSaving(false);
      }
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    if (enabled) void load();
    return () => {
      alive.current = false;
      if (testingRef.current) stopNative();
    };
  }, [enabled, lang, load]);

  const apply = useCallback(async (patch: { ttsEngine?: string; ttsVoice?: string }) => {
    const o = latest.current;
    const nextEngine = patch.ttsEngine ?? o.engine;
    const nextVoice = patch.ttsVoice ?? o.voice;
    o.onChange(patch);
    if (!o.enabled) return;
    const id = ++seq.current;
    setSaving(true);
    setError('');
    try {
      await setAndroidVoice({ engine: nextEngine, voice: nextVoice, lang: o.lang, male: o.male });
      if (!alive.current || id !== seq.current) return;
      const [eng, voices] = await Promise.all([listAndroidEngines(), listAndroidVoices(o.lang)]);
      if (!alive.current || id !== seq.current) return;
      setEngines(eng.engines);
      setList(voices);
    } catch (e) {
      if (alive.current && id === seq.current) setError(message(e));
    } finally {
      if (alive.current && id === seq.current) {
        setSaving(false);
        setLoading(false);
      }
    }
  }, []);

  const chooseEngine = useCallback((id: string) => void apply({ ttsEngine: id, ttsVoice: '' }), [apply]);
  const chooseVoice = useCallback((id: string) => void apply({ ttsVoice: id }), [apply]);
  const chooseAutomatic = useCallback(() => void apply({ ttsVoice: '' }), [apply]);
  const refresh = useCallback(() => void load(), [load]);

  const testVoice = useCallback(() => {
    const o = latest.current;
    if (!o.enabled || testingRef.current) return;
    testingRef.current = true;
    setTesting(true);
    setError('');
    void speakNative(ttsSampleText(o.lang), o.lang, o.male, o.rate, { voice: o.voice, engine: o.engine })
      .catch((e) => {
        if (alive.current) setError(message(e));
      })
      .finally(() => {
        testingRef.current = false;
        if (alive.current) setTesting(false);
      });
  }, []);

  const stopTest = useCallback(() => {
    stopNative();
    testingRef.current = false;
    setTesting(false);
  }, []);

  return {
    engines,
    list,
    voices: list ? selectableVoices(list.voices, lang) : [],
    status: ttsStatusText(list, engines),
    loading,
    saving,
    error,
    testing,
    refresh,
    chooseEngine,
    chooseVoice,
    chooseAutomatic,
    testVoice,
    stopTest,
  };
}
