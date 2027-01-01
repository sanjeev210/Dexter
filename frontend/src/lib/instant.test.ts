import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  cached: null as Array<{ name: string; steps: string[] }> | null,
  lessonsCalls: 0,
  pilot: 'ready',
  routine: null as string | null,
  memory: null as string | null,
  look: null as 'orb' | 'humanoid' | null,
  command: null as { action: string; text?: string } | null,
  commandResult: null as string | null,
  sensitive: false,
  confirmed: [] as boolean[],
  taskResult: 'Task done.',
  calls: [] as string[],
}));

vi.mock('./teach', () => ({
  cachedLessons: () => m.cached,
  lessons: async () => {
    m.lessonsCalls++;
    m.calls.push('lessons');
    return m.cached ?? [];
  },
  parseTask: (text: string, known: string[]) => {
    m.calls.push('parseTask');
    if (/^list tasks$/i.test(text)) return { do: 'list' };
    if (/^teach me /i.test(text)) return { do: 'learn', name: text.slice(9) };
    const name = known.find((n) => n.toLowerCase() === text.toLowerCase());
    return name ? { do: 'replay', name } : null;
  },
  runTask: async (task: { do: string }) => {
    m.calls.push(`task:${task.do}`);
    return m.taskResult;
  },
}));

vi.mock('./routines', () => ({
  routineCommand: async () => {
    m.calls.push('routine');
    return m.routine;
  },
}));

vi.mock('./skills', () => ({
  memoryCommand: () => {
    m.calls.push('memory');
    return m.memory;
  },
}));

vi.mock('./commands', () => ({
  parseCommand: () => {
    m.calls.push('parseCommand');
    return m.command;
  },
  needsConfirmation: () => {
    m.calls.push('needsConfirmation');
    return m.sensitive;
  },
  confirmationPrompt: (c: { action: string; text?: string }) => `Confirm ${c.action}${c.text ? ` ${c.text}` : ''}?`,
  runCommand: async (_c: { action: string }, opts?: { confirmed?: boolean }) => {
    m.calls.push('runCommand');
    m.confirmed.push(!!opts?.confirmed);
    return m.commandResult;
  },
}));

vi.mock('./phone', () => ({
  lookCommand: () => {
    m.calls.push('look');
    return m.look;
  },
  LOOK_SAID: { orb: 'Back to the orb.', humanoid: 'Switching to my humanoid form.' },
}));

vi.mock('./pilot', () => ({
  pilotState: async () => {
    m.calls.push('pilot');
    return m.pilot;
  },
}));

import { instantTurn } from './instant';

beforeEach(() => {
  m.cached = [];
  m.lessonsCalls = 0;
  m.pilot = 'ready';
  m.routine = null;
  m.memory = null;
  m.look = null;
  m.command = null;
  m.commandResult = null;
  m.sensitive = false;
  m.confirmed = [];
  m.taskResult = 'Task done.';
  m.calls = [];
});

const opts = (linked = false) => ({ linked, still: () => true, signal: new AbortController().signal });

describe('instantTurn', () => {
  it('classifies a direct command from cached lessons without awaiting the native store', async () => {
    m.command = { action: 'torch' };
    m.commandResult = 'Torch on.';

    expect(await instantTurn('torch on', opts())).toEqual({ kind: 'speak', text: 'Torch on.' });
    expect(m.lessonsCalls).toBe(0);
    expect(m.calls).not.toContain('lessons');
  });

  it('loads lessons when the cache is cold', async () => {
    m.cached = null;
    m.command = { action: 'torch' };
    m.commandResult = 'Torch on.';

    expect(await instantTurn('torch on', opts())).toEqual({ kind: 'speak', text: 'Torch on.' });
    expect(m.lessonsCalls).toBe(1);
  });

  it('keeps task > look > routine > memory > command precedence', async () => {
    m.cached = [{ name: 'torch on', steps: [] }];
    m.look = 'orb';
    m.routine = 'Routine done.';
    m.memory = 'Remembered.';
    m.command = { action: 'torch' };
    m.commandResult = 'Torch on.';

    expect(await instantTurn('torch on', opts())).toEqual({ kind: 'speak', text: 'Task done.' });
    expect(m.calls).toContain('task:replay');
    expect(m.calls).not.toContain('look');
    expect(m.calls).not.toContain('routine');

    m.cached = [];
    m.calls = [];
    expect(await instantTurn('torch on', opts())).toEqual({ kind: 'speak', text: 'Back to the orb.', look: 'orb' });
    expect(m.calls).not.toContain('routine');
    expect(m.calls).not.toContain('memory');

    m.look = null;
    m.calls = [];
    expect(await instantTurn('torch on', opts())).toEqual({ kind: 'speak', text: 'Routine done.' });
    expect(m.calls).not.toContain('memory');
    expect(m.calls).not.toContain('parseCommand');

    m.routine = null;
    m.calls = [];
    expect(await instantTurn('torch on', opts())).toEqual({ kind: 'speak', text: 'Remembered.' });
    expect(m.calls).not.toContain('parseCommand');

    m.memory = null;
    m.calls = [];
    expect(await instantTurn('torch on', opts())).toEqual({ kind: 'speak', text: 'Torch on.' });
    expect(m.calls).toContain('runCommand');
  });

  it('returns the Pilot state when a taught task needs Pilot and it is not ready', async () => {
    m.cached = [{ name: 'send report', steps: [] }];
    m.pilot = 'off';

    expect(await instantTurn('send report', opts())).toEqual({ kind: 'pilot', state: 'off' });
    expect(m.calls).toContain('pilot');
    expect(m.calls).not.toContain('task:replay');
  });

  it('lists tasks without asking Pilot', async () => {
    m.pilot = 'off';

    expect(await instantTurn('list tasks', opts())).toEqual({ kind: 'speak', text: 'Task done.' });
    expect(m.calls).not.toContain('pilot');
    expect(m.calls).toContain('task:list');
  });

  it('skips phone memory when linked to the PC', async () => {
    m.memory = 'Remembered.';
    m.command = { action: 'torch' };
    m.commandResult = 'Torch on.';

    expect(await instantTurn('torch on', opts(true))).toEqual({ kind: 'speak', text: 'Torch on.' });
    expect(m.calls).not.toContain('memory');
  });

  it('asks for confirmation before a sensitive command and executes it only when approved', async () => {
    m.command = { action: 'call', text: '+919876543210' };
    m.sensitive = true;
    m.commandResult = 'Press call when you\'re ready.';
    expect(await instantTurn('call +91 9876543210', opts())).toEqual({
      kind: 'confirm',
      command: { action: 'call', text: '+919876543210' },
      prompt: 'Confirm call +919876543210?',
    });
    expect(m.calls).toContain('needsConfirmation');
    expect(m.calls).not.toContain('runCommand');

    m.calls = [];
    expect(await instantTurn('yes', { ...opts(), approve: { action: 'call', text: '+919876543210' } })).toEqual({
      kind: 'speak',
      text: 'Press call when you\'re ready.',
    });
    expect(m.confirmed).toEqual([true]);
    expect(m.calls).not.toContain('parseCommand');
  });

  it('returns null when a command cannot run so the AI can answer', async () => {
    m.command = { action: 'open' };
    m.commandResult = null;

    expect(await instantTurn('open the door', opts())).toBeNull();
    expect(m.calls).toContain('runCommand');
  });

  it('returns null for an ordinary question', async () => {
    expect(await instantTurn('what is the capital of France', opts())).toBeNull();
  });
});
