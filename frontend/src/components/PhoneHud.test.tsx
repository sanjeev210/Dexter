import { renderToStaticMarkup } from 'react-dom/server';
import { vi } from 'vitest';
import { expect, it } from 'vitest';

vi.mock('@tauri-apps/api/app', () => ({ onBackButtonPress: async () => ({ unregister: async () => undefined }) }));
vi.mock('@tauri-apps/api/core', () => ({ Channel: class {}, invoke: async () => ({ state: 'none', done: 0 }) }));

import { PhoneHud } from './PhoneHud';

type Props = Parameters<typeof PhoneHud>[0];

const base: Props = {
  phase: 'idle',
  linked: false,
  local: false,
  log: [],
  heard: '',
  callMe: 'sir',
  look: 'orb',
  waking: false,
  update: false,
  vision: false,
  pilot: false,
  pilotCard: null,
  onPilotCard: vi.fn(),
  draft: '',
  orb: <div data-orb-mock />,
  activity: <p>activity body</p>,
  pc: <p>pc body</p>,
  sheet: null,
  onSheet: vi.fn(),
  onLook: vi.fn(),
  onVision: vi.fn(),
  onSettings: vi.fn(),
  onCore: vi.fn(),
  onDraft: vi.fn(),
  onAsk: vi.fn(),
  orbState: 'idle',
  theme: 'dark',
  model: { label: 'NVIDIA', detail: 'nvidia/nemotron-3.5-lightning-30b-a3b', needsSetup: false },
  onModel: vi.fn(),
};

const render = (more: Partial<Props> = {}, keepCss = false) => {
  const html = renderToStaticMarkup(<PhoneHud {...base} {...more} />);
  return keepCss ? html : html.replace(/<style>.*?<\/style>/gs, '');
};

it('reflects the real orb pipeline states, including executing a command', () => {
  expect(render({ orbState: 'tool', phase: 'thinking' })).toContain('Executing command');
  expect(render({ orbState: 'tool', phase: 'thinking' })).toContain('data-orb-state="tool"');
  expect(render({ orbState: 'listen', phase: 'listening' })).toContain('Listening');
  expect(render({ orbState: 'easy', phase: 'thinking' })).toContain('Thinking');
  expect(render({ orbState: 'speak', phase: 'speaking' })).toContain('Speaking');
  expect(render({ orbState: 'error', phase: 'idle' })).toContain('Something went wrong');
  expect(render({ orbState: 'success', phase: 'idle' })).toContain('Done');
});

it('shows the live partial transcript while listening', () => {
  const html = render({ phase: 'listening', orbState: 'listen', heard: 'open the camera' });
  expect(html).toContain('Listening');
  expect(html).toContain('open the camera');
  expect(html).toContain('aria-live="polite"');
});

it('shows the current AI model and opens the model library from the chip', () => {
  const html = render({ model: { label: 'NVIDIA', detail: 'nvidia/nemotron-3.5-lightning-30b-a3b', needsSetup: false } });
  expect(html).toContain('NVIDIA');
  expect(html).toContain('nvidia/nemotron-3.5-lightning-30b-a3b');
  expect(html).toContain('aria-label="Current AI model: NVIDIA, nvidia/nemotron-3.5-lightning-30b-a3b. Open model library"');
  expect(render({ model: { label: 'No model yet', detail: 'Tap to set up AI', needsSetup: true } })).toContain('Set up AI');
});

it('opens conversation history from the top bar and shows saved lines', () => {
  const log = [
    { role: 'user' as const, text: 'Set a timer for 10 minutes', at: 1_700_000_000_000 },
    { role: 'ultron' as const, text: 'Timer set for 10 minutes.' },
  ];
  const top = render({ log });
  expect(top).toContain('aria-label="Open conversation history"');
  const sheet = render({ log, sheet: 'history' });
  expect(sheet).toContain('Conversation history');
  expect(sheet).toContain('Set a timer for 10 minutes');
  expect(sheet).toContain('Timer set for 10 minutes.');
  expect(sheet).toContain('placeholder="Search conversation"');
  expect(sheet).toContain('role="tab"');
});

it('offers quick shortcuts for real instant commands', () => {
  const html = render();
  expect(html).toContain('Set a timer for 10 minutes');
  expect(html).toContain('What&#x27;s my battery?');
  expect(html).toContain('Turn on the flashlight');
  expect(html).toContain('aria-label="Quick commands"');
});

it('keeps the microphone, stop, text input and camera controls without the old phone crosshair', () => {
  const idle = render();
  expect(idle).toContain('id="ph-input"');
  expect(idle).toContain('aria-label="Talk"');
  expect(idle).toContain('aria-label="Open the camera"');
  expect(idle).not.toContain('aria-label="Switch Pilot on"');
  expect(idle).not.toContain('lucide-crosshair');
  const busy = render({ phase: 'thinking', orbState: 'easy' });
  expect(busy).toContain('aria-label="Stop"');
  const typed = render({ draft: 'hello', phase: 'listening', orbState: 'listen' });
  expect(typed).toContain('aria-label="Send"');
  expect(typed).toContain('value="hello"');
});

it('shows honest connection state, confirmations and hands-free/screen/voice banners', () => {
  expect(render({ connection: 'Checking PC link…' })).toContain('Checking PC link…');
  expect(render({ connection: 'PC not answering · using this phone' })).toContain('PC not answering · using this phone');
  const confirm = render({ pendingPrompt: 'Open the dialer for 123? Say yes to continue or no to cancel.' });
  expect(confirm).toContain('role="alertdialog"');
  expect(confirm).toContain('Open the dialer for 123?');
  expect(confirm).toContain('Yes, do it');
  expect(confirm).toContain('No, cancel');
  const wake = render({
    wake: { running: true, paused: true, phrase: 'Hey Nova', lang: 'en-IN', error: '' },
    screen: { sharing: true, pending: false, error: '' },
    voiceIssue: 'Phone voice failed: not ready',
    onScreenLook: vi.fn(),
  });
  expect(wake).toContain('Hands-free on');
  expect(wake).toContain('Say “Hey Nova”');
  expect(wake).toContain('paused');
  expect(wake).toContain('Screen sharing on');
  expect(wake).toContain('Look at screen');
  expect(wake).toContain('Phone voice failed: not ready');
  expect(wake).toContain('role="alert"');
  const pending = render({ screen: { sharing: false, pending: true, error: '' } });
  expect(pending).toContain('Waiting for Android’s screen sharing permission…');
});

it('supports dark and light themes with responsive and reduced-motion CSS', () => {
  const dark = render({ theme: 'dark' });
  expect(dark).toContain('data-theme="dark"');
  const light = render({ theme: 'light' }, true);
  expect(light).toContain('data-theme="light"');
  expect(light).toContain('.jv-phone[data-theme="light"]');
  expect(light).toContain('prefers-color-scheme: light');
  expect(light).toContain('@media (orientation:landscape)');
  expect(light).toContain('@media (max-width:359px)');
  expect(light).toContain('@media (prefers-reduced-motion:reduce)');
});

it('shows the wake-word and local-thinking status honestly', () => {
  expect(render({ orbState: 'wake', phase: 'listening' })).toContain('Wake word heard');
  const local = render({ orbState: 'easy', phase: 'thinking', local: true });
  expect(local).toContain('Thinking on this phone');
});

it('keeps the orb mounted during camera/vision mode so its canvas is not replaced', () => {
  const html = render({ vision: true });
  expect(html).toContain('data-orb-mock');
  expect(html).toContain('class="ph-core"');
});

it('keeps pilot guidance and lessons reachable without a fake card', () => {
  const ready = render({ pilotCard: 'ready' });
  expect(ready).toContain('Start Pilot');
  expect(ready).toContain('Pilot sends the words on your screen to the AI you chose.');
  const off = render({ pilotCard: 'off' });
  expect(off).toContain('Open Android settings');
  expect(render({ pilotCard: null })).not.toContain('Pilot is a premium feature');
});

it('uses the premium obsidian-gold palette with safe areas, a visualizer and reduced-motion fallback', () => {
  const dark = render({ theme: 'dark' }, true);
  for (const color of ['#08090d', '#f4eee2', '#e7bf78']) expect(dark).toContain(color);
  const light = render({ theme: 'light' }, true);
  for (const color of ['#f4efe6', '#1b1710', '#241605']) expect(light).toContain(color);
  expect(light).toContain('--acc:color-mix(in srgb,var(--acc-raw) 42%,#241605)');
  expect(light).toContain('env(safe-area-inset-top)');
  expect(light).toContain('env(safe-area-inset-bottom)');
  expect(light).toContain('env(safe-area-inset-left)');
  expect(light).toContain('env(safe-area-inset-right)');
  expect(light).toContain('class="ph-viz"');
  expect((light.match(/class="ph-viz"[^>]*>(?:<i[^>]*><\/i>){5}/) ?? []).length).toBe(1);
  expect(light).toContain('@keyframes ph-eq');
  expect(light).toContain('.ph-viz i{transform:scaleY(.38)}');
});
