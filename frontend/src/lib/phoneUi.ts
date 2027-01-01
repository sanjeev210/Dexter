/**
 * Pure helpers behind the phone UI: which models can really answer, what the
 * current-model chip should say, and conversation-history search. Nothing here
 * invents routes or model availability — it reads the same `routes()` table
 * that answers requests.
 */
import { pcKeys, routes, type AiKeys } from './brain';
import type { PhoneLink } from './phone';

export type PhoneLine = { role: 'user' | 'ultron' | 'system'; text: string; at?: number };

/**
 * What the phone is really doing right now. `checking` is shown until the first real
 * reachability probe finishes; `unreachable` means a PC is paired but did not answer;
 * `unpaired` means the user chose the PC mode but has not linked one yet.
 */
export type PhoneConnectionState = 'checking' | 'linked' | 'unreachable' | 'standalone' | 'unpaired';

export function phoneConnectionState(link: PhoneLink, reachable: boolean, checking = false): PhoneConnectionState {
  if (link.standalone) return 'standalone';
  if (!link.address.trim() || !link.key.trim()) return 'unpaired';
  if (checking) return 'checking';
  return reachable ? 'linked' : 'unreachable';
}

/** Short, honest wording for the HUD and Settings. Never calls an unreachable PC "linked". */
export function connectionLabel(state: PhoneConnectionState): string {
  switch (state) {
    case 'checking':
      return 'Checking PC link…';
    case 'linked':
      return 'Linked to your PC';
    case 'unreachable':
      return 'PC not answering · using this phone';
    case 'standalone':
      return 'Standalone · this phone only';
    default:
      return 'Not linked to a PC';
  }
}

/** Settings row wording for "Your PC". */
export function pcLinkStatus(state: PhoneConnectionState): string {
  switch (state) {
    case 'checking':
      return 'Checking…';
    case 'linked':
      return 'Linked';
    case 'unreachable':
      return 'Not answering · using this phone';
    case 'standalone':
      return 'Standalone';
    default:
      return 'Not linked yet';
  }
}

export type PhoneModel = { provider: string; model: string; local: boolean };

/** Real models that can answer on the phone right now, in the order Dexter tries them. */
export function onPhoneModels(link: PhoneLink, gemmaReady = false, pc: AiKeys = pcKeys()): PhoneModel[] {
  return routes(link, pc, [], null, gemmaReady).map((route) =>
    'url' in route
      ? { provider: route.name, model: String(route.body.model ?? ''), local: false }
      : { provider: 'Gemma', model: 'Gemma on this phone', local: true },
  );
}

export type ModelBadge = { label: string; detail: string; needsSetup: boolean };

export function modelBadge(
  link: PhoneLink,
  opts: { linked: boolean; pcModel: string; gemmaReady?: boolean; pc?: AiKeys },
): ModelBadge {
  if (opts.linked) {
    return opts.pcModel === 'qwen3.5:2b'
      ? { label: 'Qwen 3.5 2B', detail: 'On your PC', needsSetup: false }
      : { label: 'Dexter Cloud', detail: 'Via your PC', needsSetup: false };
  }
  const first = onPhoneModels(link, opts.gemmaReady ?? false, opts.pc)[0];
  if (!first) return { label: 'No model yet', detail: 'Tap to set up AI', needsSetup: true };
  if (first.local) return { label: 'Gemma', detail: 'On this phone · private', needsSetup: false };
  return { label: first.provider, detail: first.model, needsSetup: false };
}

/** Visible role names in ConversationHistory, so searching "Dexter" or "You" finds those turns. */
const ROLE_LABELS: Record<string, string> = { user: 'you', ultron: 'dexter assistant', system: 'system' };

export function filterHistory<T extends { role: string; text: string }>(lines: readonly T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...lines];
  return lines.filter(
    (line) =>
      line.text.toLowerCase().includes(q) ||
      line.role.toLowerCase().includes(q) ||
      (ROLE_LABELS[line.role]?.includes(q) ?? false),
  );
}
