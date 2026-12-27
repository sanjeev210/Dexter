/**
 * Phone appearance: system, light or dark. The phone used to be dark-only;
 * now the chosen theme is resolved here, persisted with the rest of the phone
 * settings under `ultron.settings`, and applied to the document root so the
 * HUD, sheets and settings share one palette.
 */
import { useEffect, useState } from 'react';

export type PhoneTheme = 'system' | 'light' | 'dark';
export type ResolvedPhoneTheme = 'light' | 'dark';

export type ThemeRoot = {
  classList: { toggle: (name: string, force?: boolean) => boolean };
  setAttribute: (name: string, value: string) => void;
  style: { colorScheme: string };
};

export const PHONE_SETTINGS_KEY = 'ultron.settings';
export const PHONE_THEME_ATTR = 'data-phone-theme';

/** A stored value is only trusted when it is one of the three choices. */
export function resolvePhoneTheme(theme: unknown, prefersDark: boolean): ResolvedPhoneTheme {
  const chosen: PhoneTheme = theme === 'light' || theme === 'dark' || theme === 'system' ? theme : 'system';
  return chosen === 'system' ? (prefersDark ? 'dark' : 'light') : chosen;
}

/** Read the saved phone theme before React renders (avoids a bright/dark flash on launch). */
export function readPhoneTheme(storage: Pick<Storage, 'getItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null): PhoneTheme {
  if (!storage) return 'system';
  try {
    const raw = storage.getItem(PHONE_SETTINGS_KEY);
    const parsed = raw ? (JSON.parse(raw) as { theme?: unknown }) : null;
    return parsed?.theme === 'light' || parsed?.theme === 'dark' || parsed?.theme === 'system' ? parsed.theme : 'system';
  } catch {
    return 'system';
  }
}

export function systemPrefersDark(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : true;
  } catch {
    return true;
  }
}

export function applyPhoneTheme(
  theme: unknown,
  root: ThemeRoot | null = typeof document !== 'undefined' ? (document.documentElement as unknown as ThemeRoot) : null,
  prefersDark = systemPrefersDark(),
): ResolvedPhoneTheme {
  const resolved = resolvePhoneTheme(theme, prefersDark);
  if (!root) return resolved;
  root.classList.toggle('dark', resolved === 'dark');
  root.classList.toggle('light', resolved === 'light');
  root.setAttribute(PHONE_THEME_ATTR, resolved);
  root.style.colorScheme = resolved;
  return resolved;
}

/** Resolve and apply the phone theme while mounted; follow the OS setting when on `system`. */
export function usePhoneTheme(theme: unknown, enabled = true): ResolvedPhoneTheme {
  const [resolved, setResolved] = useState<ResolvedPhoneTheme>(() => resolvePhoneTheme(theme, systemPrefersDark()));
  useEffect(() => {
    if (!enabled) {
      setResolved(resolvePhoneTheme(theme, systemPrefersDark()));
      return;
    }
    const apply = () => setResolved(applyPhoneTheme(theme));
    apply();
    if (theme !== 'system' || typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    media.addEventListener?.('change', apply);
    return () => media.removeEventListener?.('change', apply);
  }, [enabled, theme]);
  return resolved;
}
