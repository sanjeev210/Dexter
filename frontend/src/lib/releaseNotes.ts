/**
 * What changed in each version of the phone app, newest first. It ships inside the app, so
 * "What's new" works without internet. A test fails when the app's version has no notes here.
 */
export type Notes = { version: string; items: [title: string, text: string][] };

export const NOTES: Notes[] = [
  {
    version: '1.0.8',
    items: [
      ['Cleaner phone screen', 'The extra crosshair button is gone from the phone HUD; Pilot stays available by voice and in settings, and the connection label now says when the PC is checking, linked, unreachable, standalone or unpaired.'],
      ['Hands-free with your phrase', 'Turn on the optional hands-free wake service in Settings, Voice and language, choose your own wake phrase, and stop it any time from the visible notification. Dexter pauses listening while you talk to it.'],
      ['Share your screen deliberately', 'Start screen sharing from Settings; Android asks for permission every time, shows a visible Stop indicator, and Dexter captures one frame only when you ask. Protected apps that appear black are explained honestly.'],
      ['Confirm before sensitive actions', 'Dexter asks and speaks a yes/no confirmation before opening the dialer or another sensitive action, and every device action is checked against an explicit registry instead of pretending success.'],
      ['More reliable phone voice', 'Voice choices persist and restore, natural voices are preferred, fallback is shown honestly, and microphone or speech failures are surfaced instead of hidden. Timing now measures from the end of your speech to the first audible audio.'],
    ],
  },
  {
    version: '1.0.7',
    items: [
      ['A new look', 'The phone home screen is redesigned in obsidian, ivory and champagne gold, with a responsive voice visualizer, refined quick commands and clearer light and dark themes.'],
      ['Your own phone voice', 'Pick the Android speech engine and voice in Settings, Voice and language. Dexter remembers your choice, offers voices that fit your language and accent, and falls back safely if one is removed.'],
      ['Quicker replies', 'Dexter starts speaking as soon as a sentence is ready, queues sentences in order, and no longer waits for an extra audio check in standalone mode.'],
      ['Cleaner voice', 'The old metallic effect is off by default for a clearer neural voice; ULTRON_FX=1 brings it back on your PC.'],
    ],
  },
  {
    version: '1.0.6',
    items: [
      ['Updates from inside the app', 'Dexter tells you when a new version is out and installs it when you say so. Look yourself in Settings, About and help.'],
      ['New Settings', 'Every topic has its own page. Your AI keys are under AI and keys.'],
      ['The voice you choose', 'Male or female now also applies when Dexter speaks with your phone’s own voices.'],
      ['Your language', 'Dexter answers in the language you speak, English or Hindi.'],
      ['Your own look', 'The neural orb is the default. Choose another in Settings, Look and theme, or say “humanoid mode” and “orb mode”.'],
      ['A quicker Pilot', 'It opens the app you name at once and no longer waits for a busy AI at every step. It also swipes through video feeds and does every part of a longer request.'],
      ['Fixed', 'The humanoid no longer stays black on phones short of memory, and the chat never claims it took a picture or sent a message.'],
    ],
  },
  {
    version: '1.0.4',
    items: [
      ['Pilot works inside apps', 'It taps, scrolls and writes, and asks before it posts, sends, buys or deletes.'],
      ['Answers without your PC', 'Weather, news and web search.'],
      ['Memory', 'Say “Remember that I park on level 3”. Later ask “Where did I park?”'],
      ['Timers, alarms and reminders', 'They also work when your clock app only takes alarms.'],
    ],
  },
  {
    version: '1.0.3',
    items: [['Instant commands', 'Alarms, timers, music, volume, flashlight, calls and opening apps, without an AI key.']],
  },
  {
    version: '1.0.2',
    items: [
      ['Pilot', 'Tap the crosshair and say what to do. Dexter taps and types for you.'],
      ['Safer keys', 'Your AI keys are encrypted on the phone.'],
    ],
  },
  {
    version: '1.0.1',
    items: [['Dexter on your phone', 'Talk, type or show it something with the camera. On its own, or linked to your PC.']],
  },
];

const SEEN = 'ultron.notes.seen';

/** The notes to show once after an update. A first install has nothing to compare, so it gets none. */
export function unseenNotes(version: string): Notes | null {
  const mine = version.split('-')[0];
  if (!mine || localStorage.getItem(SEEN) === mine) return null;
  const usedBefore = localStorage.getItem(SEEN) || localStorage.getItem('ultron.setup') || localStorage.getItem('ultron.settings');
  const notes = NOTES.find((n) => n.version === mine);
  if (usedBefore && notes) return notes;
  notesSeen(mine);
  return null;
}
export const notesSeen = (version: string) => localStorage.setItem(SEEN, version.split('-')[0]);
