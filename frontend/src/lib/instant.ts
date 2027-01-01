/**
 * Instant phone turns, in their fixed order: taught tasks, look changes,
 * routines, memory, then deterministic commands. Returns what to say (or the
 * Pilot state that blocked a task), or null when the AI should answer.
 *
 * Lessons are prefetched while the phone is listening; when the cache is warm
 * a direct command is classified without awaiting the native lesson store.
 */
import { confirmationPrompt, needsConfirmation, parseCommand, runCommand, type Command } from './commands';
import { LOOK_SAID, lookCommand } from './phone';
import { pilotState } from './pilot';
import { routineCommand } from './routines';
import { memoryCommand } from './skills';
import { cachedLessons, lessons, parseTask, runTask } from './teach';

export type InstantTurn =
  | { kind: 'speak'; text: string; look?: 'orb' | 'humanoid' }
  | { kind: 'pilot'; state: 'old' | 'off' | 'ready' }
  | { kind: 'confirm'; command: Command; prompt: string };

export type InstantOptions = {
  linked: boolean;
  still: () => boolean;
  signal: AbortSignal;
  /** A pending sensitive command the user just said yes to. */
  approve?: Command | null;
};

export async function instantTurn(text: string, opts: InstantOptions): Promise<InstantTurn | null> {
  if (opts.approve) {
    const said = await runCommand(opts.approve, { confirmed: true });
    if (said) return { kind: 'speak', text: said };
    return null;
  }
  const known = cachedLessons() ?? (await lessons());
  const task = parseTask(text, known.map((l) => l.name));
  if (task) {
    if (task.do === 'learn' || task.do === 'replay') {
      const state = await pilotState();
      if (state !== 'ready') return { kind: 'pilot', state };
    }
    const said = await runTask(task, known, opts.signal);
    return said ? { kind: 'speak', text: said } : null;
  }
  const look = lookCommand(text);
  if (look) return { kind: 'speak', text: LOOK_SAID[look], look };
  const routine = await routineCommand(text, opts.still);
  if (routine) return { kind: 'speak', text: routine };
  if (!opts.linked) {
    const remembered = memoryCommand(text);
    if (remembered) return { kind: 'speak', text: remembered };
  }
  const command = parseCommand(text, opts.linked);
  if (command) {
    if (needsConfirmation(command)) return { kind: 'confirm', command, prompt: confirmationPrompt(command) };
    const said = await runCommand(command);
    if (said) return { kind: 'speak', text: said };
  }
  return null;
}
