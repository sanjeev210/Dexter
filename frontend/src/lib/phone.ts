/**
 * The Android app's link to the desktop Ultron.
 *
 * Synced: the PC answered at the saved Tailscale address with the pairing key,
 * so the phone uses the PC's brain, tools, voice and shared history.
 * Standalone: no PC in reach, so the phone talks to a cloud model with the
 * user's own key, speaks with Android's voice, and queues chat lines to upload
 * to the PC's history on the next sync.
 *
 * On the PC (browser HUD or desktop app) none of this applies: hub() is '' and
 * every call stays same-origin, exactly as before.
 */
import { addPluginListener, invoke } from '@tauri-apps/api/core';
import { authHeaders, isTauri } from './api';
import { copyPcKeys, type Paid, type Provider } from './brain';
import { parseTailnetAddress } from './qr';
import {
  normalizeEngineList,
  normalizeVoiceChoice,
  normalizeVoiceList,
  type AndroidEngineList,
  type AndroidTtsChoice,
  type AndroidVoiceChoice,
  type AndroidVoiceList,
} from './androidTts';
import { getLinkSecrets, LINK_SECRET_KEYS, saveLinkSecrets, useVault, type LinkSecrets } from './vault';

export type PhoneLink = {
  address: string; // https://my-pc.tail1234.ts.net (from Settings on the PC)
  key: string; // pairing key shown on the PC
  cloudBase: string; // OpenAI-compatible endpoint for standalone mode
  cloudKey: string;
  cloudModel: string;
  standalone: boolean; // chosen in Settings: never use the PC
  nvidia: string; // free keys, added in the setup screen (lib/brain.ts)
  openrouter: string;
  google: string;
  claude: string;
  openai: string;
  paid: Paid | ''; // the one paid AI you switched on, if any
  off: Provider[]; // free ones you switched off
  gemmaFirst: boolean;
};

const LINK = 'ultron.phone';
const QUEUE = 'ultron.phone.queue';
const DEFAULTS: PhoneLink = {
  address: '',
  key: '',
  cloudBase: 'https://openrouter.ai/api/v1',
  cloudKey: '',
  cloudModel: 'google/gemini-2.5-flash',
  standalone: false,
  nvidia: '',
  openrouter: '',
  google: '',
  claude: '',
  openai: '',
  paid: '',
  off: [],
  gemmaFirst: false,
};

export const onPhone = (): boolean => isTauri() && /Android/i.test(navigator.userAgent);

export function loadLink(): PhoneLink {
  try {
    const raw = JSON.parse(localStorage.getItem(LINK) || '{}') as Partial<PhoneLink>;
    return useVault() ? { ...DEFAULTS, ...raw, ...getLinkSecrets() } : { ...DEFAULTS, ...raw };
  } catch {
    return DEFAULTS;
  }
}

export function saveLink(l: PhoneLink): void {
  const cleanAddress = l.address.trim().replace(/\/+$/, '');
  const full = { ...l, address: cleanAddress };
  if (useVault()) {
    const publicPart: Record<string, unknown> = { ...full };
    const secrets: LinkSecrets = {};
    for (const k of LINK_SECRET_KEYS) {
      if (l[k]) secrets[k] = l[k];
      delete publicPart[k];
    }
    void saveLinkSecrets(secrets, publicPart, full);
    return;
  }
  localStorage.setItem(LINK, JSON.stringify(full));
}

let synced = false;
export const isSynced = (): boolean => !onPhone() || synced;

/** Prefix for Ultron API calls: '' on the PC, the PC's address on a synced phone. */
export const hub = (): string => (onPhone() && synced ? loadLink().address : '');

/** Is the PC reachable right now? Updates hub(). On sync, uploads queued chat. */
export async function checkLink(): Promise<boolean> {
  if (!onPhone()) return true;
  const { address, key, standalone, paid } = loadLink();
  const safeAddress = parseTailnetAddress(address);
  let ok = false;
  if (safeAddress && key && !standalone) {
    try {
      const r = await fetch(`${safeAddress}/v1/ultron/phone`, {
        headers: { 'X-Ultron-Phone': key },
        signal: AbortSignal.timeout(3000),
      });
      ok = r.ok;
    } catch {
      ok = false;
    }
  }
  const was = synced;
  synced = ok;
  if (ok && !was && safeAddress) await Promise.all([flushQueue(), copyPcKeys(safeAddress, key, !!paid)]);
  return ok;
}

// ------------------------------------------------------------- shared history
export type HistoryEntry = { id: string; ts: number; role: 'user' | 'ultron'; text: string; from?: string };

function readQueue(): HistoryEntry[] {
  try {
    return JSON.parse(localStorage.getItem(QUEUE) || '[]');
  } catch {
    return [];
  }
}

async function postHistory(entries: HistoryEntry[], headers: Record<string, string>): Promise<boolean> {
  try {
    const r = await fetch(`${hub()}/v1/ultron/history`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ entries }),
    });
    return r.ok;
  } catch {
    return false;
  }
}

async function flushQueue(): Promise<void> {
  const q = readQueue();
  if (q.length && (await postHistory(q, authHeaders()))) localStorage.removeItem(QUEUE);
}

/** Store one exchange in the shared history (or queue it until the PC is back). */
export async function logTurn(user: string, reply: string): Promise<void> {
  const ts = Date.now() / 1000;
  const from = onPhone() ? 'phone' : 'pc';
  const id = () => `${from}-${crypto.randomUUID()}`;
  const entries: HistoryEntry[] = [
    { id: id(), ts, role: 'user', text: user, from },
    { id: id(), ts: ts + 0.001, role: 'ultron', text: reply, from },
  ];
  if (isSynced() && (await postHistory(entries, authHeaders()))) return;
  if (onPhone()) localStorage.setItem(QUEUE, JSON.stringify([...readQueue(), ...entries].slice(-400)));
}

export async function fetchHistory(limit = 30): Promise<HistoryEntry[]> {
  if (!isSynced()) return readQueue().slice(-limit);
  try {
    const r = await fetch(`${hub()}/v1/ultron/history?limit=${limit}`, { headers: authHeaders() });
    return r.ok ? ((await r.json()).entries as HistoryEntry[]) : [];
  } catch {
    return [];
  }
}

// ------------------------------------------------- Android speech in and out
// Android's WebView has no Web Speech API, so the app's VoicePlugin (Kotlin)
// uses the phone's own recognizer and text-to-speech.

function pluginEvent<T>(plugin: string, event: string, handler: (payload: T) => void): Promise<() => void> {
  let active = true;
  return addPluginListener<T>(plugin, event, (payload) => {
    if (active) handler(payload);
  }).then((listener) => () => {
    active = false;
    void listener.unregister().catch(() => undefined);
  });
}

function voiceEvent<T>(event: string, handler: (payload: T) => void): Promise<() => void> {
  return pluginEvent('ultronvoice', event, handler);
}

/** Live partial transcript while Android is still listening. Returns an unsubscribe function. */
export async function onVoicePartial(handler: (text: string) => void): Promise<() => void> {
  return voiceEvent<{ text?: unknown }>('partial', (payload) => {
    const text = typeof payload?.text === 'string' ? payload.text.trim() : '';
    if (text) handler(text);
  });
}

/** The Android recognizer heard the end of speech. Returns an unsubscribe function. */
export async function onVoiceSpeechEnd(handler: () => void): Promise<() => void> {
  return voiceEvent<unknown>('speechEnd', () => handler());
}

/** Native TTS started playing an utterance. Returns an unsubscribe function. */
export async function onVoiceTtsStart(handler: (id: string) => void): Promise<() => void> {
  return voiceEvent<{ id?: unknown }>('ttsStart', (payload) => handler(typeof payload?.id === 'string' ? payload.id : ''));
}

/** Native TTS produced its first audio chunk for an utterance. Returns an unsubscribe function. */
export async function onVoiceTtsAudio(handler: (id: string, bytes: number) => void): Promise<() => void> {
  return voiceEvent<{ id?: unknown; bytes?: unknown }>('ttsAudio', (payload) => {
    const bytes = typeof payload?.bytes === 'number' ? payload.bytes : 0;
    if (bytes > 0) handler(typeof payload?.id === 'string' ? payload.id : '', bytes);
  });
}

// ------------------------------------------- Android hands-free wake service
// The optional foreground service listens only while the user has switched it on.
// It shows a persistent notification with Stop, pauses the moment it hears the
// wake phrase, and never stores or uploads audio itself.
export type WakeStatus = {
  running: boolean;
  paused: boolean;
  phrase: string;
  lang: string;
  error: string;
};

const bool = (v: unknown): boolean => (typeof v === 'boolean' ? v : false);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');

export function normalizeWakeStatus(raw: unknown): WakeStatus {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    running: bool(r.running),
    paused: bool(r.paused),
    phrase: text(r.phrase),
    lang: text(r.lang),
    error: text(r.error),
  };
}

export async function startWakeWord(phrase: string, lang: string): Promise<WakeStatus> {
  return normalizeWakeStatus(await invoke<unknown>('plugin:ultronwake|start', { phrase, lang }));
}

export async function stopWakeWord(): Promise<WakeStatus> {
  return normalizeWakeStatus(await invoke<unknown>('plugin:ultronwake|stop'));
}

export async function pauseWakeWord(): Promise<WakeStatus> {
  return normalizeWakeStatus(await invoke<unknown>('plugin:ultronwake|pause'));
}

export async function resumeWakeWord(): Promise<WakeStatus> {
  return normalizeWakeStatus(await invoke<unknown>('plugin:ultronwake|resume'));
}

export async function setWakeWordPhrase(phrase: string): Promise<WakeStatus> {
  return normalizeWakeStatus(await invoke<unknown>('plugin:ultronwake|setPhrase', { phrase }));
}

export async function wakeWordStatus(): Promise<WakeStatus> {
  return normalizeWakeStatus(await invoke<unknown>('plugin:ultronwake|status'));
}

/** The service heard the wake phrase. `command` is what followed it ('' when only the phrase was said). */
export async function onWakeWord(handler: (raw: string, command: string) => void): Promise<() => void> {
  return pluginEvent<{ raw?: unknown; command?: unknown }>('ultronwake', 'wake', (payload) => {
    handler(text(payload?.raw), text(payload?.command));
  });
}

export async function onWakeStatus(handler: (status: WakeStatus) => void): Promise<() => void> {
  return pluginEvent<unknown>('ultronwake', 'status', (payload) => handler(normalizeWakeStatus(payload)));
}

// ---------------------------------------------- Android screen sharing (MediaProjection)
// Consent is requested by Android every time; frames are captured only when asked
// for, converted to one transient image, and never stored by the service.
export type ScreenStatus = {
  sharing: boolean;
  pending: boolean;
  error: string;
};

export function normalizeScreenStatus(raw: unknown): ScreenStatus {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return { sharing: bool(r.sharing), pending: bool(r.pending), error: text(r.error) };
}

export type ScreenCapture = {
  ok: boolean;
  dataUrl: string;
  width: number;
  height: number;
  blank: boolean;
  message: string;
};

export function normalizeScreenCapture(raw: unknown): ScreenCapture {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    ok: bool(r.ok),
    dataUrl: text(r.dataUrl),
    width: typeof r.width === 'number' && Number.isFinite(r.width) ? r.width : 0,
    height: typeof r.height === 'number' && Number.isFinite(r.height) ? r.height : 0,
    blank: bool(r.blank),
    message: text(r.message),
  };
}

export async function startScreenShare(): Promise<ScreenStatus> {
  return normalizeScreenStatus(await invoke<unknown>('plugin:ultronscreen|start'));
}

export async function stopScreenShare(): Promise<ScreenStatus> {
  return normalizeScreenStatus(await invoke<unknown>('plugin:ultronscreen|stop'));
}

export async function screenShareStatus(): Promise<ScreenStatus> {
  return normalizeScreenStatus(await invoke<unknown>('plugin:ultronscreen|status'));
}

export async function captureScreen(): Promise<ScreenCapture> {
  return normalizeScreenCapture(await invoke<unknown>('plugin:ultronscreen|capture'));
}

export async function onScreenStatus(handler: (status: ScreenStatus) => void): Promise<() => void> {
  return pluginEvent<unknown>('ultronscreen', 'status', (payload) => handler(normalizeScreenStatus(payload)));
}

/** Android TTS engines installed on this phone and which one is active. */
export async function listAndroidEngines(): Promise<AndroidEngineList> {
  return normalizeEngineList(await invoke<unknown>('plugin:ultronvoice|listEngines'));
}

/** Android TTS voices, sorted for `lang` (e.g. en-IN), with the persisted choice/status. */
export async function listAndroidVoices(lang = ''): Promise<AndroidVoiceList> {
  return normalizeVoiceList(await invoke<unknown>('plugin:ultronvoice|listVoices', { lang }));
}

/** Apply and persist the chosen Android TTS engine/voice. Reports any safe fallback. */
export async function setAndroidVoice(choice: AndroidTtsChoice): Promise<AndroidVoiceChoice> {
  const args = {
    engine: choice.engine ?? '',
    voice: choice.voice ?? '',
    lang: choice.lang ?? 'en-US',
    male: choice.male ?? true,
  };
  return normalizeVoiceChoice(await invoke<unknown>('plugin:ultronvoice|setVoice', args));
}

export const LISTEN_TIMEOUT_MS = 20000;

/** Listen for one sentence. Resolves '' on silence, no match, or timeout. */
export async function listenOnce(lang: string, timeoutMs = LISTEN_TIMEOUT_MS): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<{ text?: string }>((resolve) => {
    timer = setTimeout(() => {
      stopNative(); // cancel the native recognizer so it can listen again
      resolve({ text: '' });
    }, timeoutMs);
  });
  try {
    const r = await Promise.race([invoke<{ text?: string }>('plugin:ultronvoice|listen', { lang }), timeout]);
    return r?.text ?? '';
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export async function speakNative(
  text: string,
  lang: string,
  male: boolean,
  rate: number,
  opts: { voice?: string; engine?: string } = {},
): Promise<void> {
  const args: Record<string, unknown> = { text, lang, male, rate };
  if (opts.voice) args.voice = opts.voice;
  if (opts.engine) args.engine = opts.engine;
  await invoke('plugin:ultronvoice|speak', args);
}

export function stopNative(): void {
  void invoke('plugin:ultronvoice|stop').catch(() => undefined);
}

/** The text of a QR code in the camera's picture, or ''. Only the middle square is read. */
export async function readQr(v: HTMLVideoElement): Promise<string> {
  const side = Math.min(v.videoWidth, v.videoHeight);
  if (!side) return '';
  const n = Math.min(side, 720);
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(v, (v.videoWidth - side) / 2, (v.videoHeight - side) / 2, side, side, 0, 0, n, n);
  const px = g.getImageData(0, 0, n, n).data;
  let gray = '';
  for (let i = 0; i < px.length; i += 4) gray += String.fromCharCode((px[i] * 77 + px[i + 1] * 150 + px[i + 2] * 29) >> 8);
  const r = await invoke<{ text?: string }>('plugin:ultronvoice|qr', { gray: btoa(gray), width: n });
  return r?.text ?? '';
}

// ------------------------------------------------------------------- cameras
export type Cam = 'back' | 'front' | 'both';

/** "open the front camera", "use both cameras", "flip the camera", "exit vision": which one, or null. */
export function cameraCommand(said: string, now: Cam): Cam | 'on' | 'off' | null {
  const s = said
    .toLowerCase()
    .replace(/[^a-z ]/g, ' ')
    .replace(/\b(ultron|dexter|please|the|my|to|mode|now)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (/^(exit|close|stop|end|turn off) (vision|cameras?)$/.test(s)) return 'off';
  if (/^(flip|switch|change) cameras?$/.test(s)) return now === 'back' ? 'front' : 'back';
  const m = s.match(/^(?:(?:open|start|turn on|switch|use|show) )?(back|rear|front|selfie|both|dual) cameras?$/);
  if (m) return /front|selfie/.test(m[1]) ? 'front' : /both|dual/.test(m[1]) ? 'both' : 'back';
  return /^((open|start|turn on) (vision|camera)|vision)$/.test(s) ? 'on' : null;
}

/** "switch to humanoid", "can you change to your human form", "back to the orb": which look, or null. */
export function lookCommand(said: string): 'orb' | 'humanoid' | null {
  const s = said
    .toLowerCase()
    .replace(/ऑर्ब|ओर्ब|और्ब|(ऑब|ओब|और|ऑफ)(?= मोड)/g, 'orb')
    .replace(/ह्यू?मै?नॉ?[^ ]*ड|होलोग्राम|इंसान(?= मोड)/g, 'humanoid')
    .replace(/मोड/g, 'mode')
    .replace(/[^a-z ]/g, ' ')
    .replace(/\b(orb|ob|humanoid)mode\b/g, '$1 mode')
    .replace(/\b(do|kar do|karo|kar|de do|ho jao|ban ?jao|jao|me|mein|main) *$/, '') // "orb mode kar do"
    .replace(/\b(humanoids|hologram|sentinel|human (oid|void|id|form|version|mode|look|avatar)|(humanity|humane|human eyed|android) (mode|form|look))\b/g, 'humanoid')
    // Speech recognition writes "orb" as one of these. Only before "mode", where they mean nothing else.
    .replace(/\b(orbs|ob|o b|obi|obe|or|ore|oar|arb|orp|aub|aur|org|orbit|off|of|all|op|herb|web|ball) (mode|mod|mood|form|look)\b/g, 'orb')
    .replace(/\bback to (the )?(orbs|ob|o b|obe|arb|orp|orbit)\b/g, 'orb')
    .replace(/^\s*((ultron|dexter|please|hey|ok|okay) )*((can|could|will|would) you )?/, '');
  // A short request that names the look. Questions and jobs about it go to the AI.
  if (s.length > 70 || !/\b(humanoid|orb)\b/.test(s)) return null;
  if (/\b(what|why|how|who|when|is|are|does|do|did|explain|tell|about|search|find|play|message|send|call|write|draw|picture|photo|video|buy|remind|remember|news|google|youtube|open the camera)\b/.test(s)) return null;
  return /\borb\b(?!.*humanoid)|\b(off|close|stop|exit|quit|leave|disable|hide|remove)\b/.test(s) ? 'orb' : 'humanoid';
}

/** The AI answers with this when it understood a wish for another look that lookCommand missed. Now and then it copies our own words from the talk so far: they count too, or it would claim a switch that didn't happen. */
export const askedLook = (reply: string): 'orb' | 'humanoid' | null => {
  const m = reply.match(/\[look: ?(orb|humanoid)\]|^\W*(?:back to the (?:red |neural )?(orb)|switching to my (humanoid) form)\b/i);
  return m ? ((m[1] ?? m[2] ?? m[3]).toLowerCase() as 'orb' | 'humanoid') : null;
};
export const LOOK_SAID = { orb: 'Back to the orb.', humanoid: 'Switching to my humanoid form.' };

type Msg = { role: string; content: string };
/** Standalone phone: put the camera picture into the last question (OpenAI image format). */
export function withImage(messages: Msg[], image: string | null): object[] {
  if (!image || !messages.length) return messages;
  const last = messages[messages.length - 1];
  const text =
    `${last.content}\n\n(This picture is what my phone camera or shared screen shows right now. Answer from it. Name things exactly, ` +
    'read any text, and say so if you cannot tell. If two pictures are side by side, they are my back and front cameras.)';
  return [...messages.slice(0, -1), { role: last.role, content: [{ type: 'text', text }, { type: 'image_url', image_url: { url: image } }] }];
}

/** A camera that has just opened sends black pictures first. */
export function isBlack(px: Uint8ClampedArray): boolean {
  for (let i = 0; i < px.length; i += 4) if (px[i] + px[i + 1] + px[i + 2] > 36) return false;
  return true;
}

/** What the phone draws: the humanoid only once it can be seen, and never over the camera's buttons. */
export const shownLook = (look: 'orb' | 'humanoid', ready: boolean, camera: boolean): 'orb' | 'humanoid' =>
  look === 'humanoid' && ready && !camera ? 'humanoid' : 'orb';
