import { onBackButtonPress } from '@tauri-apps/api/app';
import '@fontsource-variable/geist';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowUp, Camera, ChevronRight, GraduationCap, History, MessageSquareText, Mic, Orbit, PersonStanding, Play, Settings2, Sparkles, Square, Trash2, X } from 'lucide-react';
import { openKeyPage } from '../lib/brain';
import { allowPilot } from '../lib/pilot';
import { lessons, unlearn, type Lesson } from '../lib/teach';
import type { OrbState } from '../lib/orbStates';
import type { ResolvedPhoneTheme } from '../lib/phoneTheme';
import type { ModelBadge, PhoneLine } from '../lib/phoneUi';
import type { ScreenStatus, WakeStatus } from '../lib/phone';
import {
  DEXTER_DARK as D,
  DEXTER_LIGHT as L,
  LIGHT_ACCENT_INK,
  LIGHT_ACCENT_MIX,
  lightAccent,
} from '../lib/phonePalette';
import { ConversationHistory } from './ConversationHistory';

/**
 * The phone's face: one living core, one line of large text, one glass dock in thumb
 * reach. Everything else (chat, history, activity, the PC's vitals) waits in a bottom
 * sheet. Only the layout lives here: UltronPage keeps the brain, voice and state for
 * PC and phone, and passes the real pipeline state in so the HUD never invents one.
 */
type Phase = 'idle' | 'listening' | 'thinking' | 'speaking';
type Line = PhoneLine & { meta?: string };
export type Sheet = 'chat' | 'activity' | 'pc' | 'history';

const QUICK = ['Set a timer for 10 minutes', "What's my battery?", 'Turn on the flashlight', 'Set an alarm for 7 AM'];
const TABS: readonly [Sheet, string][] = [['chat', 'Chat'], ['history', 'History'], ['activity', 'Activity'], ['pc', 'PC']];

/** Android's back button closes the top layer (settings, sheet, camera) before leaving the app. */
export function useBack(open: boolean, closeTop: () => void) {
  const close = useRef(closeTop);
  close.current = closeTop;
  useEffect(() => {
    if (!open) return; // nothing to close: Android leaves the app as usual
    const listener = onBackButtonPress(() => close.current());
    return () => void listener.then((l) => l.unregister()).catch(() => undefined);
  }, [open]);
}

function greeting(name: string) {
  const h = new Date().getHours();
  return `Good ${h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening'}${name ? `, ${name}` : ''}`;
}

/** Human wording for the state the orb is really showing right now. */
export function orbLabel(state: OrbState, phase: Phase, local: boolean): string {
  switch (state) {
    case 'error':
      return 'Something went wrong';
    case 'wake':
      return 'Wake word heard';
    case 'success':
      return 'Done';
    case 'tool':
      return 'Executing command';
    case 'speak':
      return 'Speaking';
    case 'listen':
      return 'Listening';
    case 'easy':
    case 'normal':
    case 'hard':
      return local ? 'Thinking on this phone' : 'Thinking';
    default:
      if (phase === 'listening') return 'Listening';
      if (phase === 'thinking') return local ? 'Thinking on this phone' : 'Thinking';
      if (phase === 'speaking') return 'Speaking';
      return 'Tap the core to talk';
  }
}

const TEACH = 'Let me teach you to ';

/** What you taught Ultron, with every step it will do. Nothing to show: nothing on the screen. */
function Lessons({ onRun }: { onRun: (name: string) => void }) {
  const [list, setList] = useState<Lesson[]>([]);
  const load = () => void lessons().then(setList);
  useEffect(load, []);
  if (!list.length) return null;
  return (
    <div className="ph-lessons">
      <h3>Tasks you taught me</h3>
      {list.map((l) => (
        <details key={l.name}>
          <summary>{l.name}</summary>
          <ol>{l.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
          <div className="ph-give">
            <button onClick={() => onRun(l.name)}><Play size={16} aria-hidden /> Do it</button>
            <button onClick={() => window.confirm(`Forget “${l.name}”?`) && void unlearn(l.name).then(load)}><Trash2 size={16} aria-hidden /> Forget</button>
          </div>
        </details>
      ))}
    </div>
  );
}

export function PhoneHud(p: {
  phase: Phase;
  linked: boolean;
  connection?: string; // honest PC link state (checking, linked, unreachable, standalone, unpaired)
  local: boolean; // Gemma, on this phone, is answering
  log: Line[];
  heard: string;
  callMe: string;
  look: 'orb' | 'humanoid';
  waking: boolean; // the humanoid is loading
  update: boolean; // a new version is out: a dot on Settings
  vision: boolean;
  pilot: boolean;
  pilotCard: 'old' | 'off' | 'ready' | null; // the pop-up at every switch-on
  onPilotCard: (next: 'close' | 'start' | 'coffee') => void;
  wake?: WakeStatus | null;
  screen?: ScreenStatus | null;
  voiceIssue?: string;
  pendingPrompt?: string | null;
  onConfirm?: (yes: boolean) => void;
  onScreenLook?: () => void;
  onScreenStop?: () => void;
  onWakeStop?: () => void;
  draft: string;
  orb: ReactNode;
  activity: ReactNode;
  pc: ReactNode;
  sheet: Sheet | null;
  onSheet: (s: Sheet | null) => void;
  onLook: () => void;
  onVision: () => void;
  onSettings: () => void;
  onCore: () => void;
  onDraft: (s: string) => void;
  onAsk: (s: string) => void;
  orbState: OrbState;
  theme: ResolvedPhoneTheme;
  model: ModelBadge;
  onModel: () => void;
}) {
  const { phase, log } = p;
  const chatRef = useRef<HTMLDivElement>(null);
  const [talked, setTalked] = useState(false); // since opening: old history isn't a headline
  useEffect(() => {
    if (phase === 'thinking' || phase === 'speaking') setTalked(true); // an instant answer never thinks
  }, [phase]);
  useEffect(() => {
    if (p.sheet === 'chat') chatRef.current?.scrollTo({ top: chatRef.current.scrollHeight });
  }, [p.sheet, log]);

  const last = log[log.length - 1];
  const reply = [...log].reverse().find((l) => l.role === 'ultron' && l.text)?.text ?? '';
  const asked = [...log].reverse().find((l) => l.role === 'user')?.text ?? '';
  const waiting = phase === 'thinking' && !(last?.role === 'ultron' && last.text);
  const livePartial = phase === 'listening' && !!p.heard;
  const head = livePartial ? '' : p.heard || (waiting ? asked : talked && reply ? reply : p.vision ? '' : greeting(p.callMe));
  const size = head.length < 70 ? 'l' : head.length < 190 ? 'm' : 's';
  const state = orbLabel(p.orbState, phase, p.local);
  const busy = phase === 'thinking' || phase === 'speaking';
  const typed = !!p.draft.trim();
  const note = last?.role === 'system' ? last.text : p.waking ? 'The humanoid is loading. It needs the internet for that.' : '';
  const live = phase === 'listening' || phase === 'speaking' || p.orbState === 'listen' || p.orbState === 'speak';
  const sheetLabel = p.sheet === 'history' ? 'Conversation history' : 'Chat and activity';

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!typed) return;
    p.onAsk(p.draft.trim());
    p.onDraft('');
    (document.activeElement as HTMLElement | null)?.blur(); // keyboard away: the answer needs the room
  };

  return (
    <div className={`ph ${p.vision ? 'ph-seeing' : ''}`} data-theme={p.theme} data-orb-state={p.orbState}>
      <style>{CSS}</style>
      <div className="ph-aura" aria-hidden />

      <header className="ph-top">
        <div className="ph-id">
          <b><img className="ph-logo" src="/dexter-mark.png" alt="" aria-hidden />DEXTER</b>
          <span className={p.linked ? 'on' : ''}>{p.connection ?? (p.linked ? 'Linked to your PC' : 'Standalone')}</span>
        </div>
        <div className="ph-actions">
          <button type="button" className="ph-ico" onClick={() => p.onSheet('history')} aria-label="Open conversation history">
            <History size={22} />
          </button>
          <button type="button" className="ph-ico" onClick={p.onLook} aria-label={p.look === 'orb' ? 'Show the humanoid' : 'Show the orb'}>
            {p.look === 'orb' ? <PersonStanding size={22} /> : <Orbit size={22} />}
          </button>
          <button type="button" className="ph-ico" onClick={() => p.onSheet('chat')} aria-label="Chat and activity">
            <MessageSquareText size={22} />
          </button>
          <button type="button" className={`ph-ico ${p.update ? 'ph-dot' : ''}`} onClick={p.onSettings} aria-label={p.update ? 'Settings, an update is ready' : 'Settings'}>
            <Settings2 size={22} />
          </button>
        </div>
      </header>

      {!!p.pendingPrompt && (
        <section className="ph-confirm" role="alertdialog" aria-label="Confirm action">
          <p>{p.pendingPrompt}</p>
          <div className="ph-confirm-actions">
            <button type="button" className="ph-confirm-yes" onClick={() => p.onConfirm?.(true)}>Yes, do it</button>
            <button type="button" className="ph-confirm-no" onClick={() => p.onConfirm?.(false)}>No, cancel</button>
          </div>
        </section>
      )}

      {(p.wake?.running || p.wake?.error || p.screen?.sharing || p.screen?.pending || p.screen?.error || p.voiceIssue) && (
        <section className="ph-banners" aria-label="Hands-free and screen sharing">
          {p.wake?.running && (
            <div className="ph-banner" role="status">
              <Mic size={16} aria-hidden />
              <span>
                <b>Hands-free on</b>
                <small>Say “{p.wake.phrase || 'Dexter'}”{p.wake.paused ? ' · paused' : ''}</small>
              </span>
              <button type="button" className="ph-banner-stop" onClick={p.onWakeStop}>Stop</button>
            </div>
          )}
          {p.wake?.error && <p className="ph-banner ph-banner-error" role="alert">{p.wake.error}</p>}
          {p.screen?.sharing && (
            <div className="ph-banner ph-banner-screen" role="status">
              <span>
                <b>Screen sharing on</b>
                <small>Frames are captured only when you ask.</small>
              </span>
              {p.onScreenLook && <button type="button" className="ph-banner-action" onClick={p.onScreenLook}>Look at screen</button>}
              <button type="button" className="ph-banner-stop" onClick={p.onScreenStop}>Stop</button>
            </div>
          )}
          {p.screen?.pending && <p className="ph-banner" role="status">Waiting for Android’s screen sharing permission…</p>}
          {p.screen?.error && <p className="ph-banner ph-banner-error" role="alert">{p.screen.error}</p>}
          {p.voiceIssue && <p className="ph-banner ph-banner-error" role="alert">{p.voiceIssue}</p>}
        </section>
      )}

      <button
        type="button"
        className={`ph-model ${p.model.needsSetup ? 'ph-model-setup' : ''}`}
        onClick={p.onModel}
        aria-label={`Current AI model: ${p.model.label}, ${p.model.detail}. Open model library`}
      >
        <span className="ph-model-ico" aria-hidden><Sparkles size={16} /></span>
        <span className="ph-model-text">
          <span className="ph-model-top">{p.model.needsSetup ? 'Set up AI' : p.model.label}</span>
          <span className="ph-model-sub">{p.model.needsSetup ? p.model.label : p.model.detail}</span>
        </span>
        <ChevronRight size={16} aria-hidden className="ph-model-go" />
      </button>

      {/* Keep mounted during vision (CSS .ph-seeing hides it): unmounting p.orb would
          replace the canvas while the orb rAF loop still draws to the old one. */}
      <button
        type="button"
        className="ph-core"
        onClick={p.onCore}
        aria-label={phase === 'idle' ? 'Start talking' : phase === 'listening' ? 'Stop listening' : 'Interrupt'}
      >
        <svg viewBox="0 0 400 400" aria-hidden>
          <circle cx="200" cy="200" r="190" strokeWidth="6" strokeDasharray="1 8.95" />
          <circle cx="200" cy="200" r="176" strokeWidth="1.5" strokeDasharray="120 1000" className="arc" />
        </svg>
        {p.orb}
        <span className="ph-viz" aria-hidden>
          <i /><i /><i /><i /><i />
        </span>
      </button>

      <section className="ph-say" aria-live="polite">
        <p className="ph-state">
          <span className="ph-state-orb" aria-hidden />
          <span>{state}</span>
          {live && <span className="ph-wave" aria-hidden><i /><i /><i /><i /></span>}
        </p>
        {livePartial && (
          <div className="ph-transcript">
            <span className="ph-transcript-tag">Live transcript</span>
            <p className="ph-head ph-m">{p.heard}</p>
          </div>
        )}
        {head && <p className={`ph-head ph-${size} ${waiting ? 'ph-wait' : ''}`}>{head}</p>}
        {waiting && <span className="ph-typing" aria-hidden><i /><i /><i /></span>}
        {note && <p className="ph-note" role="status">{note}</p>}
      </section>

      {!p.vision && !p.waking && phase === 'idle' && (
        <nav className="ph-quick" aria-label="Quick commands">
          <span className="ph-quick-label">Quick commands</span>
          <div className="ph-ideas">
            {QUICK.map((q) => <button key={q} type="button" onClick={() => p.onAsk(q)}>{q}</button>)}
            {!talked && (
              <button type="button" className="ph-teach" onClick={() => (p.onDraft(TEACH), document.getElementById('ph-input')?.focus())}>
                <GraduationCap size={16} aria-hidden /> Teach me a task
              </button>
            )}
          </div>
        </nav>
      )}

      <form className={`ph-dock ph-dock-${phase}`} onSubmit={submit}>
        <button type="button" className={`ph-ico ${p.vision ? 'on' : ''}`} onClick={p.onVision} aria-pressed={p.vision} aria-label={p.vision ? 'Close the camera' : 'Open the camera'}>
          <Camera size={22} />
        </button>
        <label className="sr-only" htmlFor="ph-input">Message Dexter</label>
        <input id="ph-input" value={p.draft} onChange={(e) => p.onDraft(e.target.value)} placeholder={p.pilot ? 'What should I do?' : p.vision ? 'Ask about this' : 'Ask Dexter'} autoComplete="off" enterKeyHint="send" />
        {typed ? (
          <button type="submit" className="ph-go" aria-label="Send"><ArrowUp size={24} /></button>
        ) : (
          <button type="button" className="ph-go" onClick={p.onCore} aria-label={busy ? 'Stop' : phase === 'listening' ? 'Stop listening' : 'Talk'}>
            {busy ? <Square size={18} fill="currentColor" /> : phase === 'listening' ? <span className="ph-bars" aria-hidden><i /><i /><i /><i /></span> : <Mic size={24} />}
          </button>
        )}
      </form>

      {p.sheet && (
        <div className="ph-scrim" onClick={() => p.onSheet(null)}>
          <section className="ph-sheet" role="dialog" aria-label={sheetLabel} onClick={(e) => e.stopPropagation()}>
            <span className="ph-sheet-handle" aria-hidden />
            <header>
              <div className="ph-tabs" role="tablist" aria-label="Assistant panels">
                {TABS.map(([t, name]) => (
                  <button
                    key={t}
                    type="button"
                    role="tab"
                    id={`ph-tab-${t}`}
                    aria-controls="ph-panel"
                    aria-selected={p.sheet === t}
                    onClick={() => p.onSheet(t)}
                  >
                    {name}
                  </button>
                ))}
              </div>
              <button type="button" className="ph-ico" onClick={() => p.onSheet(null)} aria-label="Close"><X size={22} /></button>
            </header>
            <div className="ph-body" ref={chatRef} role="tabpanel" id="ph-panel" aria-labelledby={`ph-tab-${p.sheet}`}>
              {p.sheet === 'chat' &&
                (log.length ? (
                  log.map((l, i) => <p key={i} className={`ph-msg ph-${l.role}`}>{l.text || '···'}</p>)
                ) : (
                  <p className="ph-empty">Your chats with Dexter show up here.</p>
                ))}
              {p.sheet === 'history' && <ConversationHistory lines={log} />}
              {p.sheet === 'activity' && p.activity}
              {p.sheet === 'pc' && p.pc}
            </div>
          </section>
        </div>
      )}

      {p.pilotCard && (
        <div className="ph-scrim" onClick={() => p.onPilotCard('close')}>
          <section className="ph-sheet ph-pilot" role="dialog" aria-label="Pilot" onClick={(e) => e.stopPropagation()}>
            <header>
              <h2>Pilot is a premium feature. You get it free.</h2>
              <button type="button" className="ph-ico" onClick={() => p.onPilotCard('close')} aria-label="Close"><X size={22} /></button>
            </header>
            <p>One person builds this. If it helps you, please give something back: a star costs nothing, a chai is ₹50, a coffee ₹200.</p>
            <div className="ph-give">
              <button type="button" onClick={() => void openKeyPage('star')}>⭐ Give a star</button>
              <button type="button" onClick={() => p.onPilotCard('coffee')}>☕ Chai or coffee</button>
            </div>
            {p.pilotCard === 'old' ? (
              <p>Pilot needs Android 11 or newer.</p>
            ) : p.pilotCard === 'off' ? (
              <>
                <p>First, allow it once: in Android’s Accessibility settings, open <b>Dexter Pilot</b> and switch it on. Then tap Pilot here again.</p>
                <p className="ph-fine">Is it greyed out? Open Dexter’s App info in Android settings, tap the three dots, then “Allow restricted settings”.</p>
                <button type="button" className="ph-start" onClick={() => (p.onPilotCard('close'), void allowPilot())}>Open Android settings</button>
              </>
            ) : (
              <>
                <p className="ph-fine">Pilot sends the words on your screen to the AI you chose. It asks before it sends, buys or deletes, never types passwords, and stays out of banking apps. Stop it with STOP.</p>
                <button type="button" className="ph-start" onClick={() => p.onPilotCard('start')}>Start Pilot</button>
                <Lessons onRun={(name) => (p.onPilotCard('close'), p.onAsk(name))} />
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

const CSS = `
/* ── Dexter phone: obsidian + ivory + champagne gold ─────────────────────── */
.jv-phone{--acc-raw:${D.accent}}
.jv-phone,.ph{--text:${D.text};--muted:${D.muted};--dim:${D.dim};--bg:${D.bg};--bg-deep:${D.bgDeep};--surface:${D.surface};--surface-2:${D.surface2};
  --glass:${D.glass};--glass-strong:${D.glassStrong};--edge:${D.edge};--edge-strong:${D.edgeStrong};--scrim:${D.scrim};
  --acc:var(--acc-raw);--acc-ink:${D.accentInk};--warm:${D.warm};--ok:${D.ok};--warn:${D.warn};--danger:${D.danger};
  --go-ink:${D.accentInk};--go-from:color-mix(in srgb,var(--acc) 92%,#fff);--go-to:color-mix(in srgb,var(--acc) 68%,var(--warm));
  --shadow:0 22px 54px rgba(0,0,0,.55),0 2px 10px rgba(0,0,0,.35);--spring:cubic-bezier(.2,.9,.25,1.15)}
.jv-phone[data-theme="light"],.ph[data-theme="light"]{--text:${L.text};--muted:${L.muted};--dim:${L.dim};--bg:${L.bg};--bg-deep:${L.bgDeep};--surface:${L.surface};--surface-2:${L.surface2};
  --glass:${L.glass};--glass-strong:${L.glassStrong};--edge:${L.edge};--edge-strong:${L.edgeStrong};--scrim:${L.scrim};
  --warm:${L.warm};--ok:${L.ok};--warn:${L.warn};--danger:${L.danger};
  --go-ink:${L.accentInk};--go-from:var(--acc);--go-to:color-mix(in srgb,var(--acc) 74%,var(--warm));
  --shadow:0 18px 44px rgba(48,37,20,.14),0 2px 8px rgba(48,37,20,.08);
  --acc:color-mix(in srgb,var(--acc-raw) ${Math.round(LIGHT_ACCENT_MIX * 100)}%,${LIGHT_ACCENT_INK})}
@media (prefers-color-scheme: light){
  .jv-phone[data-theme="system"],.ph[data-theme="system"]{--text:${L.text};--muted:${L.muted};--dim:${L.dim};--bg:${L.bg};--bg-deep:${L.bgDeep};--surface:${L.surface};--surface-2:${L.surface2};
    --glass:${L.glass};--glass-strong:${L.glassStrong};--edge:${L.edge};--edge-strong:${L.edgeStrong};--scrim:${L.scrim};
    --warm:${L.warm};--ok:${L.ok};--warn:${L.warn};--danger:${L.danger};
    --go-ink:${L.accentInk};--go-from:var(--acc);--go-to:color-mix(in srgb,var(--acc) 74%,var(--warm));
    --shadow:0 18px 44px rgba(48,37,20,.14),0 2px 8px rgba(48,37,20,.08);
    --acc:color-mix(in srgb,var(--acc-raw) ${Math.round(LIGHT_ACCENT_MIX * 100)}%,${LIGHT_ACCENT_INK})}
}
.jv-phone{background:
  radial-gradient(92% 58% at 50% -8%,color-mix(in srgb,var(--acc-raw) 14%,#15120c) 0%,transparent 62%),
  radial-gradient(70% 46% at 88% 108%,color-mix(in srgb,var(--warm) 9%,transparent) 0%,transparent 72%),
  linear-gradient(180deg,var(--bg) 0%,var(--bg-deep) 100%);
  font-family:"Geist Variable",Roboto,system-ui,sans-serif;-webkit-tap-highlight-color:transparent;color:var(--text)}
.jv-phone[data-theme="light"]{background:
  radial-gradient(92% 58% at 50% -8%,color-mix(in srgb,var(--acc-raw) 20%,#fffdf8) 0%,transparent 64%),
  linear-gradient(180deg,var(--bg) 0%,var(--bg-deep) 100%)}
.jv-phone .jv-splash{background:var(--bg-deep)}
.jv-phone .jv-splash .jv-brand{font:300 30px/1 "Geist Variable",sans-serif;letter-spacing:.34em;margin-right:-.34em}
.jv-phone .jv-splash .jv-sub{font-family:"Geist Variable",sans-serif;color:var(--muted)}
.jv-phone button{font-family:inherit;cursor:pointer}
.jv-phone button:active{opacity:.68}
.jv-phone button:focus-visible,.jv-phone input:focus-visible,.jv-phone select:focus-visible,.jv-phone summary:focus-visible{outline:2px solid var(--acc);outline-offset:2px}
.jv-phone .jv-grid{display:none}
.ph{position:absolute;inset:0;z-index:1;display:flex;flex-direction:column;color:var(--text);
  padding:max(env(safe-area-inset-top),34px) env(safe-area-inset-right) max(env(safe-area-inset-bottom),18px) env(safe-area-inset-left)}
.ph>*{position:relative}
.ph-aura{position:absolute!important;inset:0;z-index:-1;pointer-events:none;overflow:hidden;transition:opacity .8s;opacity:.5}
.ph-aura::before,.ph-aura::after{content:"";position:absolute;width:120vw;height:58vh;left:-12vw;bottom:-34vh;border-radius:50%;will-change:transform;
  background:radial-gradient(closest-side,color-mix(in srgb,var(--acc-raw) 38%,transparent),transparent);animation:ph-drift 13s ease-in-out infinite alternate}
.ph-aura::after{width:86vw;height:42vh;left:36vw;bottom:-26vh;background:radial-gradient(closest-side,color-mix(in srgb,var(--warm) 28%,transparent),transparent);animation:ph-drift 9s ease-in-out infinite alternate-reverse}
.ph[data-theme="light"] .ph-aura{opacity:.3}
.jv-listening .ph-aura,.jv-speaking .ph-aura{opacity:.82}
.jv-thinking .ph-aura{opacity:.66}
.jv-thinking .ph-aura::before,.jv-thinking .ph-aura::after{animation-duration:2.4s}
@keyframes ph-drift{from{transform:translate3d(-7%,4%,0) scale(1)}to{transform:translate3d(9%,-7%,0) scale(1.12)}}
.jv-look-humanoid .ph-aura{opacity:.32}
.ph-top{flex:none;display:flex;align-items:center;gap:8px;padding:4px 10px 6px 20px}
.ph-id{flex:1;min-width:0}
.ph-id b{display:flex;align-items:center;gap:9px;font-weight:600;font-size:13.5px;letter-spacing:.26em;color:var(--text)}
.ph-logo{flex:none;width:23px;height:23px;padding:2px;border-radius:7px;background:#050507;box-shadow:inset 0 0 0 1px rgba(231,191,120,.38),0 2px 8px rgba(0,0,0,.35)}
.ph-id span{display:flex;align-items:center;gap:7px;margin-top:4px;font-size:11.5px;letter-spacing:.04em;color:var(--muted)}
.ph-id span::before{content:"";width:6px;height:6px;border-radius:50%;border:1.5px solid var(--dim)}
.ph-id span.on::before{border-color:var(--ok);background:var(--ok);box-shadow:0 0 8px color-mix(in srgb,var(--ok) 55%,transparent)}
.ph-actions{flex:none;display:flex;align-items:center;gap:2px}
.ph-ico{flex:none;display:grid;place-items:center;width:46px;height:46px;padding:0;border:1px solid transparent;border-radius:16px;background:none;color:var(--text);transition:background .2s,border-color .2s,color .2s,transform .12s}
.ph-ico:active{transform:scale(.94)}
.ph-ico.on{border-color:color-mix(in srgb,var(--acc) 48%,transparent);background:color-mix(in srgb,var(--acc) 15%,transparent);color:var(--acc)}
.ph-dot{position:relative}.ph-dot::after{content:"";position:absolute;top:9px;right:9px;width:8px;height:8px;border-radius:50%;background:var(--acc);box-shadow:0 0 0 2px var(--bg)}
/* current model chip: real route, one tap to Model library */
.ph-model{flex:none;display:flex;align-items:center;gap:10px;min-height:46px;margin:2px 14px 4px;padding:7px 12px 7px 10px;border:1px solid var(--edge);border-radius:18px;
  background:var(--glass);backdrop-filter:blur(14px) saturate(1.25);box-shadow:inset 0 1px 0 rgba(255,244,220,.07);color:var(--text);text-align:left;transition:border-color .2s,background .2s}
.ph-model:active{opacity:.85}
.ph-model-ico{flex:none;display:grid;place-items:center;width:30px;height:30px;border-radius:11px;color:var(--acc);background:color-mix(in srgb,var(--acc) 13%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--acc) 28%,transparent)}
.ph-model-text{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px}
.ph-model-top{font-size:13px;font-weight:600;line-height:1.25;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ph-model-sub{font-size:11.5px;line-height:1.3;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums}
.ph-model-go{flex:none;color:var(--dim)}
.ph-model-setup{border-color:color-mix(in srgb,var(--acc) 46%,var(--edge))}
.ph-model-setup .ph-model-top{color:var(--acc)}
.ph-confirm,.ph-banners{flex:none;display:flex;flex-direction:column;gap:8px;margin:2px 14px 4px}
.ph-confirm{padding:14px;border:1px solid color-mix(in srgb,var(--warm) 48%,var(--edge));border-radius:20px;background:var(--surface);box-shadow:var(--shadow)}
.ph-confirm p{margin:0;font-size:15px;line-height:1.42;color:var(--text)}
.ph-confirm-actions{display:flex;gap:8px}
.ph-confirm-actions button{flex:1;min-height:44px;border-radius:22px;font:600 14px "Geist Variable",sans-serif}
.ph-confirm-yes{border:0;background:var(--text);color:var(--bg-deep)}
.ph-confirm-no{border:1px solid var(--edge);background:none;color:var(--text)}
.ph-banner{display:flex;align-items:center;gap:10px;margin:0;padding:9px 12px;border:1px solid var(--edge);border-radius:16px;background:var(--surface);font-size:13px;line-height:1.35;color:var(--text)}
.ph-banner>span{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px}
.ph-banner b{font-size:13px;font-weight:600}.ph-banner small{font-size:11.5px;color:var(--muted)}
.ph-banner-error{border-color:color-mix(in srgb,var(--danger) 45%,var(--edge));color:var(--danger)}
.ph-banner button{flex:none;min-height:34px;padding:0 11px;border:1px solid var(--edge);border-radius:17px;background:none;color:var(--text);font:500 12px "Geist Variable",sans-serif}
.ph-banner .ph-banner-stop{border-color:color-mix(in srgb,var(--danger) 48%,var(--edge));color:var(--danger)}
.ph-banner-screen{border-color:color-mix(in srgb,var(--warm) 44%,var(--edge))}
/* the living core: matte obsidian glass, champagne rings, CSS equalizer */
.ph-core{flex:0 1 auto;align-self:center;position:relative;isolation:isolate;display:block;width:min(86vw,40dvh,344px);aspect-ratio:1;min-height:0;margin:auto 0 0;padding:0;border:0;background:none;border-radius:50%;transition:opacity .3s}
.ph-core::before{content:"";position:absolute;inset:3%;z-index:-1;border-radius:50%;pointer-events:none;
  background:radial-gradient(circle,color-mix(in srgb,var(--acc-raw) 18%,transparent) 0%,color-mix(in srgb,var(--warm) 7%,transparent) 46%,transparent 68%);
  opacity:.7;transition:opacity .45s,transform .45s}
.ph-core::after{content:"";position:absolute;inset:-3%;border-radius:50%;pointer-events:none;
  background:conic-gradient(from 210deg,transparent 0deg,color-mix(in srgb,var(--acc) 42%,transparent) 70deg,transparent 150deg,color-mix(in srgb,var(--warm) 26%,transparent) 250deg,transparent 360deg);
  -webkit-mask:radial-gradient(farthest-side,transparent calc(100% - 1.5px),#000 calc(100% - 1.2px));mask:radial-gradient(farthest-side,transparent calc(100% - 1.5px),#000 calc(100% - 1.2px));
  opacity:.5;animation:jv-rot 46s linear infinite}
.jv-listening .ph-core::before,.jv-speaking .ph-core::before{opacity:1;transform:scale(1.04)}
.jv-thinking .ph-core::after{animation-duration:5s;opacity:.85}
.ph-core .jv-canvas{position:absolute;inset:0;width:100%;height:100%}
/* no taps: as it turns, the ring's square corners reach over the top buttons */
.ph-core svg{pointer-events:none;position:absolute;inset:3%;width:94%;height:94%;fill:none;stroke:var(--acc);opacity:.24;animation:jv-rot 94s linear infinite;transition:opacity .5s,stroke .4s}
.ph-core svg .arc{opacity:0;transition:opacity .4s;transform-origin:center;stroke:var(--warm);stroke-linecap:round}
.jv-thinking .ph-core svg,.ph[data-orb-state="easy"] .ph-core svg,.ph[data-orb-state="normal"] .ph-core svg,.ph[data-orb-state="hard"] .ph-core svg{opacity:.64}
.jv-thinking .ph-core svg .arc,.ph[data-orb-state="easy"] .ph-core svg .arc,.ph[data-orb-state="normal"] .ph-core svg .arc,.ph[data-orb-state="hard"] .ph-core svg .arc{opacity:.9;animation:jv-rot 1.5s linear infinite}
.ph[data-orb-state="tool"] .ph-core svg{stroke:var(--warm);opacity:.72}
.ph[data-orb-state="tool"] .ph-core svg .arc{stroke:var(--acc);opacity:1;animation:jv-rot .9s linear infinite}
.ph[data-orb-state="error"] .ph-core svg{stroke:var(--danger);opacity:.7}
.ph[data-orb-state="success"] .ph-core svg{stroke:var(--ok);opacity:.55}
.ph[data-orb-state="listen"] .ph-core svg,.ph[data-orb-state="speak"] .ph-core svg{opacity:.6}
.ph-viz{position:absolute;left:50%;bottom:9%;z-index:2;display:flex;align-items:flex-end;justify-content:center;gap:4px;width:84px;height:26px;transform:translateX(-50%);pointer-events:none;opacity:.42;transition:opacity .35s}
.ph-viz i{width:3px;height:100%;border-radius:3px;background:linear-gradient(180deg,var(--acc),var(--warm));transform-origin:50% 100%;transform:scaleY(.24);box-shadow:0 0 8px color-mix(in srgb,var(--acc-raw) 32%,transparent)}
.ph-viz i:nth-child(2){transform:scaleY(.52)}
.ph-viz i:nth-child(3){transform:scaleY(.36)}
.ph-viz i:nth-child(4){transform:scaleY(.62)}
.ph-viz i:nth-child(5){transform:scaleY(.3)}
.jv-listening .ph-viz,.jv-speaking .ph-viz{opacity:.95}
.jv-listening .ph-viz i,.jv-speaking .ph-viz i{animation:ph-eq .85s ease-in-out infinite alternate}
.jv-speaking .ph-viz i{animation-duration:.58s}
.ph-viz i:nth-child(2){animation-delay:-.18s}.ph-viz i:nth-child(3){animation-delay:-.42s}.ph-viz i:nth-child(4){animation-delay:-.26s}.ph-viz i:nth-child(5){animation-delay:-.56s}
@keyframes ph-eq{from{transform:scaleY(.18)}to{transform:scaleY(1)}}
.jv-look-humanoid .ph-core{opacity:0;flex:1 1 auto;height:0}
.jv-look-humanoid .ph::after{content:"";position:absolute;inset:auto 0 0;height:52%;z-index:-1;background:linear-gradient(transparent,color-mix(in srgb,var(--bg) 94%,transparent) 62%);pointer-events:none}
.ph-say{flex:0 1 auto;min-height:0;display:flex;flex-direction:column;align-items:center;padding:6px 24px 12px;margin-bottom:auto;text-align:center}
.jv-look-humanoid .ph-say{margin-bottom:0}
.ph-state{display:inline-flex;align-items:center;gap:8px;margin:0 0 9px;padding:5px 12px;border:1px solid var(--edge);border-radius:999px;background:var(--glass);backdrop-filter:blur(10px);font-size:11.5px;font-weight:500;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);transition:color .3s,border-color .3s}
.ph-state-orb{width:6px;height:6px;border-radius:50%;background:currentColor;box-shadow:0 0 9px currentColor;animation:ph-breathe 2.2s ease-in-out infinite}
@keyframes ph-breathe{50%{opacity:.4;transform:scale(.8)}}
.ph[data-orb-state="listen"] .ph-state{color:var(--acc);border-color:color-mix(in srgb,var(--acc) 42%,var(--edge))}
.ph[data-orb-state="speak"] .ph-state{color:color-mix(in srgb,var(--acc) 82%,var(--text));border-color:color-mix(in srgb,var(--acc) 36%,var(--edge))}
.ph[data-orb-state="easy"] .ph-state,.ph[data-orb-state="normal"] .ph-state,.ph[data-orb-state="hard"] .ph-state{color:color-mix(in srgb,var(--warm) 72%,var(--text))}
.ph[data-orb-state="tool"] .ph-state{color:color-mix(in srgb,var(--warm) 78%,var(--text))}
.ph[data-orb-state="error"] .ph-state{color:var(--danger)}
.ph[data-orb-state="success"] .ph-state{color:var(--ok)}
.ph-head{margin:0;max-width:34ch;min-height:0;overflow-y:auto;overflow-wrap:anywhere;text-wrap:balance;font-weight:350;letter-spacing:-.02em;color:var(--text);scrollbar-width:none;animation:ph-up .5s var(--spring)}
.ph-l{font-size:34px;line-height:1.14}.ph-m{font-size:23px;line-height:1.32;letter-spacing:-.01em}.ph-s{max-height:30dvh;font-size:18px;line-height:1.45;font-weight:400;letter-spacing:0;text-wrap:pretty}
.ph-wait{background:linear-gradient(100deg,color-mix(in srgb,var(--text) 55%,transparent) 35%,var(--text) 50%,color-mix(in srgb,var(--text) 55%,transparent) 75%) 0/260% 100%;-webkit-background-clip:text;background-clip:text;color:transparent;animation:ph-shine 1.7s linear infinite}
@keyframes ph-shine{from{background-position:130% 0}to{background-position:-30% 0}}
@keyframes ph-up{from{opacity:0;transform:translateY(14px)}}
.ph-transcript{display:flex;flex-direction:column;align-items:center;gap:6px;max-width:34ch;padding:12px 18px;border:1px solid color-mix(in srgb,var(--acc) 26%,var(--edge));border-radius:20px;background:var(--glass);backdrop-filter:blur(14px)}
.ph-transcript-tag{font-size:10.5px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--acc)}
.ph-transcript .ph-head{font-weight:400;text-wrap:pretty;max-height:24dvh}
.ph-typing{display:inline-flex;gap:5px;margin-top:5px}
.ph-typing i{width:5px;height:5px;border-radius:50%;background:color-mix(in srgb,var(--warm) 72%,var(--text));animation:ph-typing 1.1s ease-in-out infinite}
.ph-typing i:nth-child(2){animation-delay:.15s}.ph-typing i:nth-child(3){animation-delay:.3s}
@keyframes ph-typing{0%,60%,100%{opacity:.25;transform:translateY(0)}30%{opacity:1;transform:translateY(-4px)}}
.ph-note{margin:14px 0 0;padding:10px 16px;border:1px solid var(--edge);border-radius:16px;background:var(--glass);font-size:14px;line-height:1.45;color:var(--text)}
/* quick shortcuts for real instant commands */
.ph-quick{flex:none;display:flex;flex-direction:column;gap:7px;padding:0 0 10px}
.ph-quick-label{padding:0 18px;font-size:10.5px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--dim)}
.ph-ideas{display:flex;gap:8px;overflow-x:auto;padding:0 14px 2px;scrollbar-width:none;scroll-snap-type:x proximity;scroll-padding:14px}
.ph-ideas::-webkit-scrollbar{display:none}
.ph-ideas button,.pv-asks button{flex:none;display:inline-flex;align-items:center;gap:7px;height:44px;padding:0 15px;border:1px solid var(--edge);border-radius:22px;background:var(--glass);color:var(--text);font:400 14px "Geist Variable",sans-serif;scroll-snap-align:start;transition:border-color .2s,background .2s}
.ph-ideas button:active{background:color-mix(in srgb,var(--acc) 12%,var(--glass))}
.ph-ideas .ph-teach{color:color-mix(in srgb,var(--acc) 74%,var(--text));border-color:color-mix(in srgb,var(--acc) 34%,var(--edge))}
.ph-dock{flex:none;display:flex;align-items:center;gap:3px;margin:0 12px 4px;padding:6px;border-radius:34px;background:var(--glass);backdrop-filter:blur(18px) saturate(1.35);
  box-shadow:inset 0 1px 0 rgba(255,244,220,.12),inset 0 0 0 1px var(--edge),var(--shadow)}
.ph-dock::before{content:"";position:absolute;inset:-12px 8%;z-index:-1;border-radius:50px;background:linear-gradient(90deg,var(--acc-raw),var(--warm),var(--acc-raw)) 0/200% 100%;filter:blur(22px);opacity:.14;transition:opacity .5s;animation:ph-flow 5s linear infinite}
.ph-dock-listening::before,.ph-dock-speaking::before{opacity:.34}
.ph-dock-thinking::before{opacity:.4;animation-duration:1.4s}
@keyframes ph-flow{to{background-position:200% 0}}
.ph-dock input{flex:1;min-width:0;height:54px;padding:0 6px;border:0;background:none;color:var(--text);font:400 17px "Geist Variable",sans-serif}
.ph-dock input:focus-visible{outline:none!important}
.ph-dock:focus-within{box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--acc) 62%,transparent),var(--shadow)}
.ph-dock input::placeholder{color:var(--muted);opacity:1}
.ph-go{flex:none;display:grid;place-items:center;width:54px;height:54px;padding:0;border:0;border-radius:50%;color:var(--go-ink);background:linear-gradient(150deg,var(--go-from),var(--go-to));box-shadow:inset 0 1px 1px rgba(255,255,255,.35),0 6px 18px color-mix(in srgb,var(--acc-raw) 26%,transparent);transition:border-radius .35s var(--spring),transform .12s}
.ph-go:active{transform:scale(.94)}
.ph-dock-thinking .ph-go,.ph-dock-speaking .ph-go{border-radius:19px}
.ph-bars{display:flex;align-items:center;gap:4px;height:24px}
.ph-bars i{width:4px;height:100%;border-radius:2px;background:currentColor;transform:scaleY(.3);animation:ph-bar .8s ease-in-out infinite alternate}
.ph-bars i:nth-child(2){animation-delay:-.5s}.ph-bars i:nth-child(3){animation-delay:-.2s}.ph-bars i:nth-child(4){animation-delay:-.7s}
@keyframes ph-bar{to{transform:scaleY(1)}}
/* Small voice waveform next to the state text: level ticks up while audio flows (listening or speaking). */
.ph-wave{display:inline-flex;align-items:center;gap:2px;height:13px;margin-left:2px;vertical-align:middle}
.ph-wave i{width:3px;height:100%;border-radius:2px;background:currentColor;transform:scaleY(.25);animation:ph-wave 1s ease-in-out infinite alternate}
.ph-wave i:nth-child(1){animation-delay:-.2s}.ph-wave i:nth-child(2){animation-delay:-.6s}.ph-wave i:nth-child(3){animation-delay:-.4s}.ph-wave i:nth-child(4){animation-delay:-.8s}
@keyframes ph-wave{to{transform:scaleY(1)}}
/* Pulsing ring on the mic / start / stop button, driven by the dock phase:
   listening = slow gold, speaking = faster gold, thinking = copper. Idle = no ring. */
.ph-dock-listening .ph-go{--ring:color-mix(in srgb,var(--acc) 55%,transparent);animation:ph-ring 1.7s ease-out infinite}
.ph-dock-speaking .ph-go{--ring:color-mix(in srgb,var(--acc) 55%,transparent);animation:ph-ring 1.1s ease-out infinite}
.ph-dock-thinking .ph-go{--ring:color-mix(in srgb,var(--warm) 55%,transparent);animation:ph-ring .8s ease-out infinite}
@keyframes ph-ring{0%{box-shadow:inset 0 1px 1px rgba(255,255,255,.35),0 0 0 0 var(--ring)}75%{box-shadow:inset 0 1px 1px rgba(255,255,255,.35),0 0 0 15px transparent}100%{box-shadow:inset 0 1px 1px rgba(255,255,255,.35),0 0 0 0 transparent}}
/* sheets */
.ph-scrim{position:absolute!important;inset:0;z-index:5;display:flex;align-items:flex-end;background:var(--scrim);backdrop-filter:blur(4px);animation:jv-fade .2s}
.ph-sheet{display:flex;flex-direction:column;width:100%;height:80dvh;border:1px solid var(--edge);border-bottom:0;border-radius:30px 30px 0 0;background:var(--surface);box-shadow:0 -22px 56px rgba(0,0,0,.42),inset 0 1px 0 rgba(255,244,220,.1);animation:ph-rise .42s cubic-bezier(.2,.9,.25,1)}
.ph-sheet-handle{flex:none;display:block;width:42px;height:4px;margin:10px auto 0;border-radius:2px;background:var(--edge-strong)}
@keyframes ph-rise{from{transform:translateY(100%)}}
.ph-sheet>header{flex:none;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 10px 8px 14px}
.ph-tabs{display:flex;gap:2px;padding:4px;border-radius:24px;background:color-mix(in srgb,var(--text) 7%,transparent);min-width:0;overflow-x:auto;scrollbar-width:none}
.ph-tabs::-webkit-scrollbar{display:none}
.ph-tabs button{flex:none;min-height:44px;padding:0 14px;border:0;border-radius:20px;background:none;color:var(--muted);font:500 14px "Geist Variable",sans-serif;white-space:nowrap;transition:background .25s,color .25s}
.ph-tabs button[aria-selected=true],.ph-tabs button[aria-pressed=true]{background:var(--text);color:var(--bg-deep)}
.ph-body{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;display:flex;flex-direction:column;gap:10px;padding:8px 18px max(env(safe-area-inset-bottom),24px)}
.ph-msg{flex:none;margin:0;max-width:86%;font-size:16px;line-height:1.5;overflow-wrap:anywhere}
.ph-msg.ph-user{align-self:flex-end;padding:11px 16px;border-radius:22px 22px 6px 22px;background:color-mix(in srgb,var(--acc) 20%,var(--surface));border:1px solid color-mix(in srgb,var(--acc) 30%,transparent)}
.ph-msg.ph-ultron{align-self:flex-start;padding:4px 0}
.ph-msg.ph-system{align-self:center;text-align:center;font-size:14px;color:var(--muted)}
.ph-pilot{height:auto;max-height:86dvh;overflow-y:auto;gap:14px;padding-bottom:max(env(safe-area-inset-bottom),24px)}
.ph-pilot h2{margin:0;font:500 21px/1.3 "Geist Variable",sans-serif;color:var(--text)}
.ph-pilot p{margin:0;padding:0 16px;font-size:16px;line-height:1.5;color:var(--text)}.ph-pilot .ph-fine{font-size:14px;color:var(--muted)}
.ph-give{display:flex;gap:8px;padding:0 16px}
.ph-give button{flex:1;min-height:48px;border:1px solid var(--edge);border-radius:24px;background:var(--glass);color:var(--text);font:500 15px "Geist Variable",sans-serif}
.ph-start{flex:none;min-height:54px;margin:0 16px;border:0;border-radius:27px;background:var(--text);color:var(--bg-deep);font:600 17px "Geist Variable",sans-serif}
.ph-lessons{padding:0 16px}.ph-lessons h3{margin:6px 0;font:500 17px "Geist Variable",sans-serif;color:var(--text)}
.ph-lessons summary{min-height:48px;display:flex;align-items:center;font-size:16px;overflow-wrap:anywhere}.ph-lessons summary::after{content:"+";margin-left:auto;padding-left:12px;font-size:22px;color:var(--muted)}.ph-lessons details[open]>summary::after{content:"–"}
.ph-lessons ol{list-style:decimal;margin:0 0 12px;padding-left:22px;font-size:15px;line-height:1.6;color:var(--muted)}.ph-lessons .ph-give{padding:0 0 12px}.ph-lessons .ph-give button{display:inline-flex;align-items:center;justify-content:center;gap:8px}
.ph-empty{margin:auto;max-width:28ch;text-align:center;font-size:16px;line-height:1.5;color:var(--muted)}
.ph-body .jv-feed{max-height:none;gap:16px}
.ph-body .jv-feed b,.ph-body .jv-feed time,.ph-body .jv-meter span,.ph-body .jv-meter b,.ph-body dt{font-family:"Geist Variable",sans-serif;font-size:14px;letter-spacing:0;text-transform:none}
.ph-body .jv-feed b{color:var(--text)}.ph-body .jv-feed span{font-size:14px}
.ph-body .jv-meters{grid-template-columns:1fr;gap:18px}
.ph-body dl{display:grid;grid-template-columns:auto 1fr;gap:12px;margin:10px 0 0;font-size:15px}
.ph-body dt{color:var(--muted)}.ph-body dd{margin:0;text-align:right;overflow-wrap:anywhere}
.ph-seeing .ph-core,.ph-seeing .ph-aura,.ph-seeing .ph-top,.ph-seeing .ph-model,.ph-seeing .ph-quick{display:none}
.ph-seeing{pointer-events:none;justify-content:flex-end}.ph-seeing>*{pointer-events:auto}
.ph-seeing .ph-say{margin:0 14px 78px;padding:16px 20px;border:1px solid var(--edge);border-radius:26px;background:var(--glass-strong);backdrop-filter:blur(16px);text-align:left;align-items:flex-start}
.ph-seeing .ph-head{max-width:none;font-size:18px;line-height:1.42;font-weight:400;letter-spacing:0;max-height:30dvh;text-wrap:pretty}
.ph-seeing .ph-note{margin:0;padding:0;border:0;background:none}
/* settings drawer shell + controls shared with desktop drawer class names */
.jv-phone .jv-drawer{width:100%;border:0;background:var(--bg);color:var(--text);gap:22px;padding:max(env(safe-area-inset-top),36px) 20px max(env(safe-area-inset-bottom),28px)}
.jv-phone .jv-drawer h2{font:400 28px/1 "Geist Variable",sans-serif;letter-spacing:-.02em;text-transform:none;color:var(--text)}
.jv-phone .jv-drawer label,.jv-phone .jv-drawer fieldset{font-size:15px}
.jv-phone .jv-drawer legend{font-size:18px;font-weight:500;color:var(--text);margin-bottom:12px}
.jv-phone .jv-drawer select,.jv-phone .jv-drawer label>input:not([type]),.jv-phone .jv-drawer label>input[type=password]{width:100%;min-width:0;height:52px;padding:0 14px;border:1px solid var(--edge);border-radius:16px;background:var(--surface);color:var(--text);font:400 16px "Geist Variable",sans-serif}
.jv-phone .jv-drawer .jv-icon{width:48px;height:48px;border-radius:50%;border:0;background:color-mix(in srgb,var(--text) 8%,transparent);color:var(--text)}
.jv-phone .jv-drawer .jv-reset{height:52px;border-radius:26px;border-color:var(--edge);color:var(--text);font:500 15px "Geist Variable",sans-serif}
.jv-phone .pl-mode button{flex:1}
.jv-phone [role=switch]{appearance:none;flex:none;position:relative;width:56px;height:32px;margin:0;border-radius:16px;background:color-mix(in srgb,var(--text) 20%,transparent);transition:background .2s;cursor:pointer}
.jv-phone [role=switch]::before{content:"";position:absolute;inset:-8px}
.jv-phone [role=switch]::after{content:"";position:absolute;left:4px;top:4px;width:24px;height:24px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.35);transition:transform .2s}
.jv-phone [role=switch]:checked{background:var(--acc)}.jv-phone [role=switch]:checked::after{transform:translateX(24px)}
.jv-phone .jv-drawer .jv-go{display:flex;align-items:center;justify-content:center;gap:10px}
.jv-phone .jv-drawer details{display:flex;flex-direction:column;gap:14px;border-top:1px solid var(--edge)}
.jv-phone .jv-drawer details>*{margin-bottom:14px}.jv-phone .jv-drawer details .jv-reset{width:100%}
.jv-phone .jv-drawer summary{min-height:48px;display:flex;align-items:center;margin:0;color:var(--text)}
.jv-phone .jv-drawer summary::after{content:"+";margin-left:auto;font-size:24px;font-weight:300;color:var(--muted)}.jv-phone .jv-drawer details[open]>summary::after{content:"–"}
.jv-phone .jv-drawer .jv-hint{font-size:15px;line-height:1.45;color:var(--muted)}
.jv-phone .jv-swatches{justify-content:space-between;gap:4px}
.ph-head::-webkit-scrollbar,.pv-asks::-webkit-scrollbar{display:none}
@media (max-height:700px){.ph-core{width:min(82vw,36dvh,300px)}.ph-quick-label{display:none}.ph-l{font-size:28px}}
@media (max-height:600px){.ph-quick{display:none}.ph-l{font-size:24px}.ph-model{margin-bottom:0}}
@media (orientation:landscape) and (max-height:520px){.ph-core{width:min(38vw,42dvh)}.ph-quick{display:none}.ph-l{font-size:24px}.ph-model{margin-top:0}.ph-viz{bottom:7%;height:20px}}
@media (max-width:359px){.ph-top{padding-left:14px;gap:2px}.ph-actions{gap:0}.ph-ico{width:42px;height:42px}.ph-id b{font-size:13px;letter-spacing:.18em}.ph-model{margin-inline:10px}.ph-say{padding-inline:16px}.ph-l{font-size:28px}.ph-dock{margin-inline:8px}.ph-ideas button{height:42px;padding:0 12px;font-size:13px}.ph-tabs button{padding:0 10px;font-size:13px}}
@media (prefers-reduced-motion:reduce){.ph *,.ph *::before,.ph *::after{animation:none!important;transition:none!important}.ph-wait{background:none;color:var(--text)}.ph-viz i{transform:scaleY(.38)}}
`;
