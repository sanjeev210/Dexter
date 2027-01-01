import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ArrowLeft, AudioLines, ChevronRight, CircleHelp, Cpu, Download, ExternalLink, Heart, History, KeyRound, MessageSquareText, Monitor, Palette, ShieldCheck, type LucideIcon } from 'lucide-react';
import { cloudNames, errorText, openKeyPage } from '../lib/brain';
import { onPhone, type PhoneLink, type ScreenStatus, type WakeStatus } from '../lib/phone';
import { voiceLabel } from '../lib/androidTts';
import { useAndroidTts } from '../lib/useAndroidTts';
import { allowPilot } from '../lib/pilot';
import { onPhoneModels, pcLinkStatus, type PhoneConnectionState, type PhoneLine } from '../lib/phoneUi';
import { DEFAULT_WAKE_PHRASE, normalizeWakePhrase, wakePhraseError } from '../lib/handsFree';
import { NOTES, type Notes } from '../lib/releaseNotes';
import type { License } from '../lib/license';
import type { Settings } from '../pages/UltronPage';
import { ConversationHistory } from './ConversationHistory';
import { OtherAi, PhoneLinkSettings } from './PhoneLink';
import { GemmaStep, KeyStep, SETUP_CSS, useGemma } from './PhoneSetup';
import { UpdateRow, type UpdateState } from './PhoneUpdate';

/**
 * Settings on the phone, laid out like Android's own: a short menu with the current value under
 * each name, every topic on its own page, and "About and help" last. The PC keeps its drawer.
 */
export type SettingsPage = 'menu' | 'ai' | 'gemma' | 'other' | 'models' | 'downloads' | 'pc' | 'voice' | 'talk' | 'history' | 'look' | 'support' | 'about' | 'permissions' | 'help' | 'notes';
const PARENT: Partial<Record<SettingsPage, SettingsPage>> = {
  gemma: 'ai', other: 'ai', models: 'ai', downloads: 'ai',
  history: 'talk',
  permissions: 'about',
  help: 'about', notes: 'about',
};
/** Where "back" goes; null closes Settings. */
export const pageBefore = (page: SettingsPage): SettingsPage | null => (page === 'menu' ? null : PARENT[page] ?? 'menu');

const TITLES: Record<SettingsPage, string> = {
  menu: 'Settings',
  ai: 'AI and keys',
  gemma: 'Gemma on this phone',
  other: 'Another AI',
  models: 'Model library',
  downloads: 'Model downloads',
  pc: 'Your PC',
  voice: 'Voice and language',
  talk: 'Conversation',
  history: 'Conversation history',
  look: 'Look and theme',
  support: 'Support Dexter',
  about: 'About and help',
  permissions: 'Permissions and privacy',
  help: 'What you can say',
  notes: 'What’s new',
};
const THEMES: [Settings['theme'], string][] = [['system', 'System'], ['light', 'Light'], ['dark', 'Dark']];
const LANGS: Record<Settings['lang'], string> = {
  'en-IN': 'English (India)',
  'en-GB': 'English (UK)',
  'en-US': 'English (US)',
  'hi-IN': 'Hindi',
  'pt-BR': 'Português (Brasil)',
};
type LookId = Settings['orb'] | 'humanoid';
const LOOKS: [LookId, string, string][] = [
  ['neural', 'Neural orb', 'The orb that reacts to everything. Dexter’s own'],
  ['classic', 'Web orb', 'A glowing web. Lighter, for older phones'],
  ['humanoid', 'Humanoid', 'The hologram, full screen'],
];
const lookOf = (s: Settings): LookId => (s.look === 'humanoid' ? 'humanoid' : s.orb);
const HELP: [title: string, text: string, say?: string][] = [
  ['Talk to it', 'Tap the orb and speak, or type below.', 'What’s the weather in Pune?'],
  ['Quick commands', 'Alarms, timers, music, volume, calls and opening apps work at once, without an AI key.', 'Set a timer for 10 minutes'],
  ['Show it something', 'Tap the camera, point it at a menu, a plant or a page, and ask.', 'Translate this'],
  ['Let it use your apps', 'Say “Pilot mode” or ask Dexter to do a task on your phone; it opens the Pilot card. Pilot asks before it posts, sends, buys or deletes, and STOP ends it.', 'Open the calculator and work out 5 plus 4'],
  ['Memory', 'It keeps what you tell it on this phone.', 'Remember that I park on level 3'],
  ['Change the look', 'Tap the figure at the top, or say it.', 'Humanoid mode'],
  ['With your PC', 'When it’s linked, your PC gets the commands. Add “on my phone” to do them here.', 'Set an alarm for 7 on my phone'],
];

type Props = {
  page: SettingsPage;
  onPage: (p: SettingsPage | null) => void;
  settings: Settings;
  update: (patch: Partial<Settings>) => void;
  onReset: () => void;
  onLook: (look: Settings['look'], orb: Settings['orb']) => void;
  accents: Record<Settings['accent'], { label: string; c: string }>;
  pcVoices: readonly (readonly [id: string, name: string])[];
  phoneVoices: SpeechSynthesisVoice[];
  link: PhoneLink;
  linked: boolean; // the PC answers right now
  connection?: PhoneConnectionState;
  wake?: WakeStatus | null;
  onWakeToggle?: (on: boolean) => void;
  onWakeStop?: () => void;
  screen?: ScreenStatus | null;
  screenMessage?: string;
  onScreenToggle?: (on: boolean) => void;
  onScreenLook?: () => void;
  onScreenStop?: () => void;
  onLink: (l: PhoneLink) => void;
  onSave: (l: PhoneLink) => void;
  onScan: () => void;
  onForget: () => void;
  adhd: boolean | null; // null: kept on the PC, which isn't there
  onAdhd: (on: boolean) => void;
  supporter: License | null;
  onKey: (key: string) => Promise<boolean>;
  onSupport: () => void;
  updates: UpdateState;
  log?: PhoneLine[];
};

export function PhoneSettings(p: Props) {
  const { page, onPage: go, settings: s, update, link } = p;
  const gemma = useGemma();
  const title = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLElement>(null);
  useEffect(() => {
    if (body.current) body.current.scrollTop = 0;
    title.current?.focus({ preventScroll: true }); // a screen reader says where you are
  }, [page]);

  const clouds = cloudNames(link);
  const version = p.updates.mine.split('-')[0];
  const found = p.updates.update?.version;
  const male = s.kokoroVoice[1] === 'm';
  const android = useAndroidTts({
    enabled: onPhone() && page === 'voice' && (!p.linked || s.engine === 'browser'),
    engine: s.ttsEngine,
    voice: s.ttsVoice,
    lang: s.lang,
    male,
    rate: s.rate,
    onChange: update,
  });
  const voiceName = !p.linked || s.engine !== 'browser' ? (male ? 'Male' : 'Female') : 'Phone voice';
  const wakePhrase = normalizeWakePhrase(s.wakePhrase ?? '') || DEFAULT_WAKE_PHRASE;
  const wakeError = s.wakePhrase === undefined ? null : wakePhraseError(s.wakePhrase);
  const log = p.log ?? [];
  const models = onPhoneModels(link, gemma?.state === 'ready');
  const gemmaNow = gemma?.state === 'ready'
    ? 'Ready, works without internet'
    : gemma && ['loading', 'waiting', 'checking'].includes(gemma.state)
      ? `Downloading ${Math.round((gemma.done ?? 0) * 100)}%`
      : 'Private and free, no key. 2.5 GB';

  return (
    <aside ref={body} className="jv-drawer ps" role="dialog" aria-modal="true" aria-labelledby="ps-title">
      <style>{SETUP_CSS + CSS}</style>
      <header className="ps-head">
        <button className="ph-ico" onClick={() => go(pageBefore(page))} aria-label={page === 'menu' ? 'Close settings' : 'Back'}><ArrowLeft size={24} /></button>
        <h2 id="ps-title" ref={title} tabIndex={-1}>{TITLES[page]}</h2>
      </header>
      <div className="ps-page" key={page}>
        {page === 'menu' && (
          <>
            <Card>
              <Row icon={KeyRound} name="AI and keys" now={clouds.join(', ') || (gemma?.state === 'ready' ? 'Gemma on this phone' : 'Add a free key')} onClick={() => go('ai')} />
              <Row icon={Monitor} name="Your PC" now={p.connection ? (link.standalone ? 'Standalone' : p.connection === 'linked' ? 'Linked' : pcLinkStatus(p.connection)) : link.standalone ? 'Not used' : p.linked ? 'Linked' : link.address && link.key ? 'Not answering' : 'Not linked yet'} onClick={() => go('pc')} />
            </Card>
            <Card>
              <Row icon={AudioLines} name="Voice and language" now={`${voiceName}, ${LANGS[s.lang]}`} onClick={() => go('voice')} />
              <Row icon={MessageSquareText} name="Conversation" now={`${s.replyStyle === 'short' ? 'Short' : 'Detailed'} replies${s.callMe ? `, calls you ${s.callMe}` : ''}`} onClick={() => go('talk')} />
              <Row icon={Palette} name="Look and theme" now={`${LOOKS.find(([l]) => l === lookOf(s))?.[1]}, ${p.accents[s.accent].label}`} onClick={() => go('look')} />
            </Card>
            <Card>
              <Row icon={Heart} name="Support Dexter" now={p.supporter ? `Thank you, ${p.supporter.who}` : 'Dexter is free. Help keep it going'} onClick={() => go('support')} />
              <Row icon={CircleHelp} name="About and help" now={found ? `Version ${found} is ready for you` : `Version ${version}`} dot={!!found} onClick={() => go('about')} />
            </Card>
          </>
        )}

        {page === 'ai' && (
          <>
            <h3 className="ps-section-title">AI providers and API keys</h3>
            <p className="jv-hint">Keys stay in Android Keystore on this phone and go only to the service you chose.</p>
            <div className="pu ps-pu"><KeyStep link={link} onSave={p.onSave} /></div>
            <h3 className="ps-section-title">Models on this phone</h3>
            <Card>
              <Row icon={Cpu} name="Model library" now={models.length ? `${models.length} ${models.length === 1 ? 'model' : 'models'} ready` : 'See what can answer'} onClick={() => go('models')} />
              <Row icon={Download} name="Model downloads" now={gemmaNow} onClick={() => go('downloads')} />
              <Row name="Gemma on this phone" now={gemmaNow} onClick={() => go('gemma')} />
              <Row name="Another AI" now={link.cloudKey ? 'Key added' : 'Any service with an OpenAI-style address'} onClick={() => go('other')} />
            </Card>
          </>
        )}
        {page === 'gemma' && <div className="pu ps-pu"><GemmaStep link={link} gemma={gemma} onSave={p.onSave} /></div>}
        {page === 'other' && <OtherAi link={link} onChange={p.onLink} onSave={p.onSave} />}
        {page === 'models' && (
          <>
            <p className="jv-hint">These are the models Dexter can really use right now, in the order it tries them.</p>
            {p.linked && <p className="ps-banner" role="status">Your PC is answering now. These models are still used when Dexter runs on this phone alone.</p>}
            <Card>
              {models.length ? models.map((m, i) => (
                <div key={`${m.provider}-${m.model}-${i}`} className="ps-row ps-model">
                  <span className="ps-model-icon" aria-hidden><Cpu size={20} /></span>
                  <span>
                    <b>{m.provider}</b>
                    <small>{m.model}</small>
                    <span className="ps-badges">
                      <em className="ps-badge">{m.local ? 'On this phone' : 'Configured'}</em>
                      {m.local && <em className="ps-badge ps-badge-ok">Private</em>}
                    </span>
                  </span>
                </div>
              )) : (
                <div className="ps-text">
                  <b>No model configured yet</b>
                  <p>Add a free AI key under AI providers, link your PC, or download Gemma on this phone.</p>
                </div>
              )}
            </Card>
            <h3 className="ps-section-title">More in Phase 3</h3>
            <Card>
              <Soon name="Browse all models" now="Search and compare models from one screen" />
              <Soon name="Switch models per chat" now="Pick a different model without changing your settings" />
            </Card>
          </>
        )}
        {page === 'downloads' && (
          <>
            <h3 className="ps-section-title">Gemma on this phone</h3>
            <div className="pu ps-pu"><GemmaStep link={link} gemma={gemma} onSave={p.onSave} /></div>
            <h3 className="ps-section-title">More in Phase 3</h3>
            <Card>
              <Soon name="More on-device models" now="Download additional private models with pause and resume" />
              <Soon name="Download over mobile data" now="Choose Wi‑Fi only or mobile data for each download" />
            </Card>
            <p className="jv-hint">Gemma needs about 2.5 GB free and works best on Wi‑Fi. You can leave Dexter while it downloads.</p>
          </>
        )}

        {page === 'pc' && (
          <>
            <PhoneLinkSettings link={link} linked={p.linked} connection={p.connection} onChange={p.onLink} onSave={p.onSave} onScan={p.onScan} onForget={p.onForget} />
            {p.linked && (
              <label>
                Your PC answers with
                <select value={s.model} onChange={(e) => update({ model: e.target.value as Settings['model'] })}>
                  <option value="ultron-free">Cloud first (fast, free)</option>
                  <option value="qwen3.5:2b">Its own AI only (private, slower)</option>
                </select>
              </label>
            )}
          </>
        )}

        {page === 'voice' && (
          <>
            <label>
              Language you speak
              <select value={s.lang} onChange={(e) => update({ lang: e.target.value as Settings['lang'] })}>
                {(Object.keys(LANGS) as Settings['lang'][]).map((l) => <option key={l} value={l}>{LANGS[l]}</option>)}
              </select>
            </label>
            {p.linked && (
              <label>
                Voice engine
                <select value={s.engine} onChange={(e) => update({ engine: e.target.value as Settings['engine'] })}>
                  <option value="ultron">Dexter (natural neural voice)</option>
                  <option value="browser">Phone voice (instant)</option>
                  <option value="kokoro">Kokoro (your PC, about 3 s per sentence)</option>
                </select>
              </label>
            )}
            {!p.linked ? (
              <Pick name="Voice" now={male ? 'bm_george' : 'bf_emma'} from={[['bm_george', 'Male'], ['bf_emma', 'Female']]} onPick={(v) => update({ kokoroVoice: v })} />
            ) : s.engine === 'browser' ? (
              !onPhone() && (
                <label>
                  Voice
                  <select value={s.browserVoice} onChange={(e) => update({ browserVoice: e.target.value })}>
                    <option value="">Auto (best British voice)</option>
                    {p.phoneVoices.filter((v) => /^en/i.test(v.lang)).map((v) => <option key={v.name} value={v.name}>{v.name} · {v.lang}</option>)}
                  </select>
                </label>
              )
            ) : (
              <label>
                Voice
                <select value={s.kokoroVoice} onChange={(e) => update({ kokoroVoice: e.target.value })}>
                  {p.pcVoices.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </select>
              </label>
            )}
            {onPhone() && (!p.linked || s.engine === 'browser') && (
              <>
                <h3 className="ps-section-title">Phone voice (Android TTS)</h3>
                <label>
                  Android engine
                  <select value={s.ttsEngine} onChange={(e) => android.chooseEngine(e.target.value)} disabled={android.saving}>
                    <option value="">Automatic (phone default engine)</option>
                    {android.engines.map((e) => (
                      <option key={e.id} value={e.id}>{e.label}{e.default ? ' · default' : ''}</option>
                    ))}
                    {s.ttsEngine && !android.engines.some((e) => e.id === s.ttsEngine) && (
                      <option value={s.ttsEngine}>Saved: {s.ttsEngine}</option>
                    )}
                  </select>
                </label>
                <label>
                  Android voice
                  <select value={s.ttsVoice} onChange={(e) => android.chooseVoice(e.target.value)} disabled={android.saving}>
                    <option value="">Automatic (best matching voice)</option>
                    {android.voices.map((v) => (
                      <option key={v.id} value={v.id}>{voiceLabel(v)}</option>
                    ))}
                    {s.ttsVoice && !android.voices.some((v) => v.id === s.ttsVoice) && (
                      <option value={s.ttsVoice}>Saved: {s.ttsVoice} (unavailable or checking)</option>
                    )}
                  </select>
                </label>
                <p className="jv-hint" role="status">{android.error || android.status}</p>
                <p className="jv-hint">Natural voices for your language and accent come first. If a saved voice is removed, Dexter falls back to the best matching voice.</p>
                <div className="ps-tts-actions">
                  <button type="button" className="jv-reset" onClick={android.testVoice} disabled={android.testing}>
                    {android.testing ? 'Speaking…' : 'Test voice'}
                  </button>
                  {android.testing && <button type="button" className="jv-reset" onClick={android.stopTest}>Stop</button>}
                  <button type="button" className="jv-reset" onClick={android.refresh} disabled={android.loading}>
                    {android.loading ? 'Checking…' : 'Refresh voices'}
                  </button>
                  {!!s.ttsVoice && <button type="button" className="jv-reset" onClick={android.chooseAutomatic}>Use best voice</button>}
                </div>
              </>
            )}
            <label>
              <span>Speaking speed <output>{s.rate.toFixed(2)}×</output></span>
              <input type="range" min="0.7" max="1.5" step="0.05" value={s.rate} onChange={(e) => update({ rate: Number(e.target.value) })} />
            </label>
            <label>
              Wake phrase
              <input value={s.wakePhrase ?? DEFAULT_WAKE_PHRASE} onChange={(e) => update({ wakePhrase: e.target.value })} maxLength={40} autoCapitalize="words" spellCheck={false} />
              {wakeError && <small role="alert">{wakeError}</small>}
            </label>
            <Card>
              <Switch name={`Say “${wakePhrase}” to start`} now="Follow-ups within 30 seconds don’t need it" on={s.wakeWord} onFlip={(on) => update({ wakeWord: on })} />
            </Card>
            {onPhone() && p.onWakeToggle && (
              <>
                <h3 className="ps-section-title">Hands-free wake word</h3>
                <Card>
                  <Switch name="Hands-free wake service" now="Listens while switched on with a visible notification and Stop. Pauses while you talk to Dexter." on={!!p.wake?.running} onFlip={p.onWakeToggle} />
                </Card>
                <p className="jv-hint" role="status">
                  {p.wake?.error
                    ? p.wake.error
                    : p.wake?.running
                      ? `Listening for “${p.wake.phrase || wakePhrase}”${p.wake.paused ? ' · paused' : ''}. Android’s notification has a Stop button.`
                      : 'Off. Dexter listens only when you tap Talk or switch this on.'}
                </p>
                {p.wake?.running && (
                  <button type="button" className="jv-reset" onClick={p.onWakeStop}>Stop hands-free</button>
                )}
              </>
            )}
          </>
        )}

        {page === 'talk' && (
          <>
            <Pick name="Replies" now={s.replyStyle} from={[['short', 'Short'], ['detailed', 'Detailed']]} onPick={(v) => update({ replyStyle: v })} />
            <label>
              Dexter calls you
              <input value={s.callMe} onChange={(e) => update({ callMe: e.target.value })} placeholder="sir" />
            </label>
            <label>
              Who made it, when someone asks
              <input value={s.creator} onChange={(e) => update({ creator: e.target.value })} placeholder="Your name" />
              <small>Stays on this phone.</small>
            </label>
            {p.adhd !== null && (
              <Card>
                <Switch name="ADHD mode" now="Short answers, the next step first, one step at a time. Kept on your PC" on={p.adhd} onFlip={p.onAdhd} />
              </Card>
            )}
            <Card>
              <Row icon={History} name="Conversation history" now={log.length ? `${log.length} messages in this session` : 'See what you and Dexter talked about'} onClick={() => go('history')} />
            </Card>
            {onPhone() && p.onScreenToggle && (
              <>
                <h3 className="ps-section-title">Screen sharing</h3>
                <Card>
                  <Switch name="Share my screen with Dexter" now="Android asks for permission first. A visible notification and Stop stay on screen; frames are captured only when you ask." on={!!p.screen?.sharing || !!p.screen?.pending} onFlip={p.onScreenToggle} />
                </Card>
                <p className="jv-hint" role="status">
                  {p.screen?.error
                    ? p.screen.error
                    : p.screen?.pending
                      ? 'Waiting for Android’s screen sharing permission…'
                      : p.screen?.sharing
                        ? 'Screen sharing is on. Protected apps may appear black; Dexter says when a frame is blank.'
                        : 'Off. Nothing on your screen is captured or stored.'}
                </p>
                {p.screen?.sharing && (
                  <div className="ps-tts-actions">
                    {p.onScreenLook && <button type="button" className="jv-reset" onClick={p.onScreenLook}>Look at my screen</button>}
                    <button type="button" className="jv-reset" onClick={p.onScreenStop}>Stop sharing</button>
                  </div>
                )}
                {p.screenMessage && <p className="jv-hint" role="status">{p.screenMessage}</p>}
              </>
            )}
          </>
        )}
        {page === 'history' && <ConversationHistory lines={log} />}

        {page === 'look' && (
          <>
            <fieldset>
              <legend>Appearance <output>{THEMES.find(([t]) => t === s.theme)?.[1] ?? 'System'}</output></legend>
              <div className="ph-tabs ps-theme" role="group" aria-label="Appearance">
                {THEMES.map(([t, label]) => (
                  <button key={t} type="button" data-theme-option={t} aria-pressed={s.theme === t} onClick={() => update({ theme: t })}>{label}</button>
                ))}
              </div>
              <p className="jv-hint">System follows your phone’s light or dark setting. Your choice is saved with your other settings.</p>
            </fieldset>
            <fieldset>
              <legend>Your default look</legend>
              <Card>
                {LOOKS.map(([l, name, about]) => (
                  <label key={l} className="ps-row">
                    <span><b>{name}</b><small>{about}</small></span>
                    <input type="radio" name="look" checked={lookOf(s) === l} onChange={() => p.onLook(l === 'humanoid' ? 'humanoid' : 'orb', l === 'humanoid' ? s.orb : l)} />
                  </label>
                ))}
              </Card>
            </fieldset>
            <p className="jv-hint">Dexter opens with this one. Say “humanoid mode” or “orb mode”, or tap the figure at the top, to change it for now.</p>
            <fieldset>
              <legend>Colour <output>{p.accents[s.accent].label}</output></legend>
              <div className="jv-swatches">
                {(Object.keys(p.accents) as Settings['accent'][]).map((k) => (
                  <button key={k} className={s.accent === k ? 'on' : ''} style={{ '--sw': p.accents[k].c } as CSSProperties} onClick={() => update({ accent: k })} aria-label={p.accents[k].label} aria-pressed={s.accent === k} />
                ))}
              </div>
            </fieldset>
          </>
        )}

        {page === 'support' && <Support supporter={p.supporter} onKey={p.onKey} onSupport={p.onSupport} />}

        {page === 'about' && (
          <>
            <UpdateRow s={p.updates} />
            <section className="ps-ident" aria-label="About Dexter">
              <p><b>Dexter</b> is your personal AI assistant: it listens, answers out loud, and in Pilot it works your phone for you.</p>
              <p className="ps-ident-sub">Open source, by Nitish and contributors.</p>
            </section>
            <Card>
              <Row icon={ShieldCheck} name="Permissions and privacy" now="What Dexter can use, and what stays on your phone" onClick={() => go('permissions')} />
              <Row name="What’s new" now="What changed in each version" onClick={() => go('notes')} />
              <Row name="What you can say" now="Examples for everything Dexter does" onClick={() => go('help')} />
            </Card>
            <Links from={[
              ['problem', 'Report a problem', 'Opens GitHub. Never post your AI keys'],
              ['privacy', 'Privacy', 'What leaves your phone, and where it goes'],
              ['star', 'Source code', 'Open source, by Nitish and contributors'],
              ['credits', 'Credits', 'The projects Pilot builds on']
            ]} />
            <Reset onReset={p.onReset} />
          </>
        )}
        {page === 'permissions' && (
          <>
            <p className="jv-hint">Android asks for each permission only when Dexter needs it. You can change any of them later in Android Settings; nothing here is a fake toggle.</p>
            <Card>
              <Perm name="Microphone" now="Used only when you tap Talk, switch on Hands-free wake service, or start voice setup. The wake service shows a persistent notification with Stop, pauses when you talk to Dexter, and never stores or uploads audio itself." />
              <Perm name="Screen capture" now="Uses Android MediaProjection only after Android’s permission prompt. A visible notification and Stop control stay on screen; frames are captured only when you ask and are never stored. Protected apps can appear black, and Dexter says so instead of pretending it saw the screen." />
              <Perm name="Camera" now="Open only while you use the camera or scan your PC’s code. A picture is sent only with the question you ask, never as a video." />
              <Perm name="Alarms and timers" now="Dexter hands alarms, timers and reminders to Android’s clock app, so they ring on time even after a restart." />
              <Perm name="Accessibility" now="Pilot uses Dexter’s accessibility service to read the screen and tap for you, only while Pilot is switched on. It asks before sending, buying or deleting and never types passwords." />
              <Perm name="Internet" now="Used for your chosen cloud AI providers, app updates, and linking to your PC. Requests go only to services you configured." />
            </Card>
            <button type="button" className="jv-reset jv-go ps-btn" onClick={() => void allowPilot()}>Open Accessibility settings</button>
            <Card>
              <Perm name="Android Keystore" now="AI keys and the PC pairing key are stored with Android Keystore (AES-256-GCM) on this phone, never in plain text." />
              <Perm name="Privacy" now="Your conversations, memory and settings stay on this phone unless you send a question to an AI provider. Nothing is sold or shared." />
              <Perm name="No analytics" now="Dexter has no analytics or advertising SDK." />
            </Card>
            <Links from={[
              ['privacy', 'Full privacy write-up', 'What leaves your phone, and where it goes']
            ]} />
          </>
        )}
        {page === 'help' && (
          <Card>
            {HELP.map(([name, text, say]) => (
              <div key={name} className="ps-text">
                <b>{name}</b>
                <p>{text}</p>
                {say && <q>{say}</q>}
              </div>
            ))}
          </Card>
        )}
        {page === 'notes' && (
          <>
            {NOTES.map((n) => (
              <section key={n.version} aria-labelledby={`v${n.version}`}>
                <h3 id={`v${n.version}`}>Version {n.version}{n.version === version && <small>You have this one</small>}</h3>
                <Card><Changes notes={n} /></Card>
              </section>
            ))}
            <Links from={[
              ['releases', 'All versions', 'On GitHub']
            ]} />
          </>
        )}
      </div>
    </aside>
  );
}

/** Once after an update: what the new version brings. */
export function WhatsNew({ notes, onClose }: { notes: Notes; onClose: () => void }) {
  return (
    <div className="ph-scrim up-over" onClick={onClose}>
      <style>{CSS}</style>
      <section className="ph-sheet ps-new" role="dialog" aria-modal="true" aria-labelledby="ps-new" onClick={(e) => e.stopPropagation()}>
        <h2 id="ps-new">What’s new in {notes.version}</h2>
        <div className="ps-scroll" tabIndex={0} role="group" aria-label="Changes"><Changes notes={notes} /></div>
        <button className="ph-start" autoFocus onClick={onClose}>Got it</button>
      </section>
    </div>
  );
}

const Changes = ({ notes }: { notes: Notes }) => notes.items.map(([name, text]) => <div key={name} className="ps-text"><b>{name}</b><p>{text}</p></div>);
const Card = ({ children }: { children: ReactNode }) => <div className="ps-card">{children}</div>;

/** A future capability is shown plainly as unavailable: no button, no switch, no fake control. */
function Soon({ name, now }: { name: string; now: string }) {
  return (
    <div className="ps-row ps-soon" aria-disabled="true">
      <span><b>{name}</b><small>{now}</small></span>
      <em className="ps-badge ps-badge-soft">Coming soon · Phase 3</em>
    </div>
  );
}

function Perm({ name, now }: { name: string; now: string }) {
  return <div className="ps-text ps-perm"><b>{name}</b><p>{now}</p></div>;
}

function Row({ icon: Icon, name, now, dot, out, onClick }: { icon?: LucideIcon; name: string; now: string; dot?: boolean; out?: boolean; onClick: () => void }) {
  return (
    <button className="ps-row" onClick={onClick}>
      {Icon && <Icon size={24} strokeWidth={1.75} aria-hidden />}
      <span><b>{name}</b><small className={dot ? 'on' : ''}>{now}</small></span>
      {out ? <ExternalLink size={18} aria-hidden /> : <ChevronRight size={20} aria-hidden />}
    </button>
  );
}

function Switch({ name, now, on, onFlip }: { name: string; now: string; on: boolean; onFlip: (on: boolean) => void }) {
  return (
    <label className="ps-row">
      <span><b>{name}</b><small>{now}</small></span>
      <input type="checkbox" role="switch" checked={on} onChange={(e) => onFlip(e.target.checked)} />
    </label>
  );
}

/** One of two: both are in sight, one tap. */
function Pick<T extends string>({ name, now, from, onPick }: { name: string; now: T; from: [T, string][]; onPick: (v: T) => void }) {
  return (
    <div className="ps-pick">
      <span>{name}</span>
      <div className="ph-tabs pl-mode" role="group" aria-label={name}>
        {from.map(([v, label]) => <button key={v} aria-pressed={now === v} onClick={() => onPick(v)}>{label}</button>)}
      </div>
    </div>
  );
}

function Links({ from }: { from: [page: Parameters<typeof openKeyPage>[0], name: string, now: string][] }) {
  const [note, setNote] = useState('');
  return (
    <>
      <Card>
        {from.map(([page, name, now]) => <Row key={page} out name={name} now={now} onClick={() => (setNote(''), void openKeyPage(page).catch((e) => setNote(errorText(e))))} />)}
      </Card>
      {note && <p className="jv-hint" role="alert">{note}</p>}
    </>
  );
}

function Reset({ onReset }: { onReset: () => void }) {
  const [step, setStep] = useState<'' | 'ask' | 'done'>('');
  if (step !== 'ask')
    return (
      <>
        <button className="jv-reset" onClick={() => setStep('ask')}>Reset settings</button>
        {step && <p className="jv-hint" role="status">Done. Everything is back to how it came.</p>}
      </>
    );
  return (
    <div className="ps-ask" role="alertdialog" aria-label="Reset settings?">
      <p>Voice, language, conversation, look, theme and colour go back to how they came. Your AI keys, PC link and memory stay.</p>
      <button className="jv-reset jv-go" onClick={() => (onReset(), setStep('done'))}>Yes, reset</button>
      <button className="jv-reset" autoFocus onClick={() => setStep('')}>Cancel</button>
    </div>
  );
}

function Support({ supporter, onKey, onSupport }: { supporter: Props['supporter']; onKey: Props['onKey']; onSupport: () => void }) {
  const [key, setKey] = useState('');
  const [bad, setBad] = useState(false);
  return (
    <>
      <p className="jv-hint">Dexter is free and open source. A small tip pays for the time that goes into it.</p>
      <button className="jv-reset jv-go" onClick={onSupport}>Support Dexter</button>
      {supporter ? (
        <p className="jv-hint">Thank you, {supporter.who}. New features reach you first{supporter.exp < '2090' ? `, until ${supporter.exp}` : ''}.</p>
      ) : (
        <form onSubmit={(e) => (e.preventDefault(), void onKey(key).then((ok) => setBad(!ok)))}>
          <label>
            Supporter key
            <input value={key} onChange={(e) => (setKey(e.target.value), setBad(false))} placeholder="PRO1...." spellCheck={false} autoCapitalize="none" />
          </label>
          <button className="jv-reset" disabled={!key.trim()}>Add key</button>
          <p className="jv-hint" role="status">
            {bad ? 'That key is not valid, or it has run out.' : 'Supporters get new features about six weeks before everyone else. Everything else stays free.'}
          </p>
        </form>
      )}
    </>
  );
}

const CSS = `
.jv-phone .jv-drawer.ps{position:fixed;inset:0;z-index:10;display:block;color-scheme:inherit;padding:0;background:var(--bg);color:var(--text);animation:ps-in .22s cubic-bezier(.2,.8,.2,1)}
.ps-head{position:sticky;top:0;z-index:3;display:flex;align-items:center;gap:8px;max-width:640px;margin:0 auto;padding:max(env(safe-area-inset-top),34px) 16px 12px;background:color-mix(in srgb,var(--bg) 88%,transparent);backdrop-filter:blur(16px);border-bottom:1px solid color-mix(in srgb,var(--edge) 60%,transparent)}
.ps-head .ph-ico{flex:none;margin-left:-6px}
.jv-phone .ps-head h2{flex:1;min-width:0;margin:0;font:500 26px/1.15 "Geist Variable",sans-serif;letter-spacing:-.02em;color:var(--text);text-transform:none;outline:none;overflow-wrap:anywhere}
.ps-page{display:flex;flex-direction:column;gap:20px;max-width:640px;margin:0 auto;padding:16px 16px max(env(safe-area-inset-bottom),32px);animation:ps-in .22s cubic-bezier(.2,.8,.2,1)}
@keyframes ps-in{from{opacity:0;transform:translateX(20px)}}
.ps-section-title{margin:4px 4px -10px;font:600 11px/1.3 "Geist Variable",sans-serif;letter-spacing:.16em;text-transform:uppercase;color:var(--dim)}
.ps-card{overflow:hidden;border:1px solid var(--edge);border-radius:24px;background:var(--surface);box-shadow:0 8px 28px rgba(0,0,0,.14)}
.ps-card>*+*{border-top:1px solid var(--edge)}
.ps-ident p{margin:0 0 6px;font-size:16px;line-height:1.5;color:var(--text)}.ps-ident b{font-weight:600}
.ps-ident-sub{font-size:14px;line-height:1.4;color:var(--muted)}
.jv-phone .jv-drawer .ps-row{display:flex;flex-direction:row;align-items:center;gap:16px;width:100%;min-height:72px;padding:12px 18px;border-width:0;border-radius:0;background:none;color:var(--text);text-align:left;font:400 16px/1.35 "Geist Variable",sans-serif}
.ps-card>.ps-row+.ps-row{border-top:1px solid var(--edge)!important}
.ps-row:active{background:color-mix(in srgb,var(--acc) 8%,transparent)}
.ps-row:focus-visible{outline-offset:-3px}
.ps-row>svg{flex:none;color:var(--muted)}.ps-row>svg:first-child{color:color-mix(in srgb,var(--acc) 66%,var(--text))}
.ps-row span{flex:1;min-width:0}.ps b,.ps-new b{font-weight:500}.ps-row b{display:block;font-size:17px;line-height:1.35}
.ps small{display:block;margin-top:2px;font-size:14px;line-height:1.4;color:var(--muted);overflow-wrap:anywhere}
.ps small.on{color:var(--text)}.ps small.on::before{content:"";display:inline-block;width:8px;height:8px;margin-right:8px;border-radius:50%;background:var(--acc)}
.ps legend{display:flex;align-items:baseline;gap:10px;width:100%}
.ps legend output{float:none;margin-left:auto;font-size:14px;font-weight:400;color:var(--muted)}
.ps-pick{display:flex;flex-direction:column;gap:8px;font-size:15px;color:var(--muted)}
.ps-pick .ph-tabs button,.ps .pl-mode button{min-width:0;padding-inline:8px;overflow-wrap:anywhere}
.ps-theme{display:grid;grid-template-columns:repeat(3,1fr);gap:4px;width:100%;padding:4px;border:1px solid var(--edge);border-radius:20px;background:var(--surface);overflow:visible}
.ps-theme button{min-height:48px;border:0;border-radius:16px;background:none;color:var(--muted);font:500 15px "Geist Variable",sans-serif;transition:background .2s,color .2s}
.ps-theme button[aria-pressed=true]{background:var(--text);color:var(--bg-deep);box-shadow:0 2px 8px rgba(0,0,0,.15)}
.ps input[type=radio]{flex:none;width:24px;height:24px;margin:0;accent-color:var(--acc)}
.ps-tts-actions{display:flex;flex-wrap:wrap;gap:8px}.ps-tts-actions .jv-reset{flex:1 1 140px;margin:0}
.ps-text{padding:16px 18px;font-size:16px;line-height:1.45;color:var(--text)}.ps-text b{font-size:17px}
.ps-text p{margin:4px 0 0;color:var(--muted);text-wrap:pretty}.ps-text q{display:block;margin-top:8px;color:var(--text)}
.ps h3{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 12px;margin:0 0 10px;font:500 18px/1.3 "Geist Variable",sans-serif;color:var(--text)}
.ps h3 small{margin:0}
.ps form,.ps-ask{display:flex;flex-direction:column;gap:14px}.ps-ask p{margin:0;font-size:16px;line-height:1.45;color:var(--text)}
.ps .jv-hint{margin:0;padding:0 2px;color:var(--muted)}.ps .jv-reset{flex:none}
.jv-phone .jv-drawer .pu.ps-pu{position:static;padding:0;overflow:visible;background:none}
/* model library, downloads, permissions, history */
.ps-banner{margin:0;padding:12px 16px;border:1px solid color-mix(in srgb,var(--acc) 34%,var(--edge));border-radius:18px;background:color-mix(in srgb,var(--acc) 9%,var(--surface));font-size:14px;line-height:1.45;color:var(--text)}
.ps-model{align-items:flex-start!important;min-height:0!important;padding:16px 18px!important;background:none!important}
.ps-row>.ps-model-icon{flex:none!important;display:grid!important;place-items:center;width:40px;height:40px;border-radius:14px;color:var(--acc)!important;background:color-mix(in srgb,var(--acc) 12%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--acc) 24%,transparent)}
.ps-badges{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
.ps-badge{flex:none;display:inline-flex;align-items:center;min-height:24px;padding:0 9px;border-radius:999px;background:color-mix(in srgb,var(--acc) 12%,transparent);color:color-mix(in srgb,var(--acc) 76%,var(--text));font:600 11px/1 "Geist Variable",sans-serif;font-style:normal;letter-spacing:.04em;white-space:nowrap}
.ps-badge-ok{background:color-mix(in srgb,var(--ok) 14%,transparent);color:var(--ok)}
.ps-badge-soft{flex:none;background:color-mix(in srgb,var(--text) 8%,transparent);color:var(--muted)}
.ps-soon{gap:14px!important;min-height:0!important;padding:15px 18px!important;background:none!important}
.ps-soon b{color:var(--muted)}
.ps-soon small{margin-top:3px}
.ps-perm{padding:15px 18px}
.ps-btn{width:100%;min-height:52px;border-radius:26px}
.jv-phone .ps .jv-reset{min-height:50px}
.jv-phone .ps .ch{padding-top:2px}
.jv-phone .ps-new{height:auto;max-height:86dvh;padding:28px 0 max(env(safe-area-inset-bottom),20px)}
.ps-new h2{margin:0;padding:0 24px 8px;font:400 26px/1.2 "Geist Variable",sans-serif;letter-spacing:-.02em}
.ps-scroll{flex:1;min-height:0;overflow-y:auto;padding:0 6px;margin-bottom:14px}.ps-scroll>*+*{border-top:1px solid var(--edge)}
.ps-new .ph-start{flex:none}
/* narrow phones, big text: the colours wrap */
.jv-phone .ps .jv-swatches{flex-wrap:wrap;justify-content:flex-start;gap:12px}
@media (max-width:359px){.ps-head{padding-inline:12px}.jv-phone .ps-head h2{font-size:22px}.ps-page{padding-inline:12px}.jv-phone .jv-drawer .ps-row{gap:12px;padding-inline:14px}.ps-theme button{font-size:14px}}
@media (prefers-reduced-motion:reduce){.jv-phone .jv-drawer.ps,.ps-page{animation:none}}
`;
