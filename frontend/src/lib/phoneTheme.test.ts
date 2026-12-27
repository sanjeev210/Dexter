import { describe, expect, it } from 'vitest';
import { applyPhoneTheme, readPhoneTheme, resolvePhoneTheme, type ThemeRoot } from './phoneTheme';

function fakeRoot() {
  const classes = new Set<string>();
  const attrs = new Map<string, string>();
  const root = {
    classList: {
      toggle: (name: string, force?: boolean) => {
        const on = force === undefined ? !classes.has(name) : force;
        if (on) classes.add(name);
        else classes.delete(name);
        return on;
      },
    },
    setAttribute: (name: string, value: string) => void attrs.set(name, value),
    style: { colorScheme: '' },
  } as unknown as ThemeRoot;
  return { root, classes, attrs };
}

describe('resolvePhoneTheme', () => {
  it('keeps explicit light and dark choices', () => {
    expect(resolvePhoneTheme('light', true)).toBe('light');
    expect(resolvePhoneTheme('dark', false)).toBe('dark');
  });

  it('follows the system for system and unknown values', () => {
    expect(resolvePhoneTheme('system', false)).toBe('light');
    expect(resolvePhoneTheme('system', true)).toBe('dark');
    expect(resolvePhoneTheme('sepia', true)).toBe('dark');
    expect(resolvePhoneTheme(undefined, false)).toBe('light');
  });
});

describe('applyPhoneTheme', () => {
  it('applies the resolved theme class, attribute and color scheme', () => {
    const { root, classes, attrs } = fakeRoot();
    expect(applyPhoneTheme('light', root, true)).toBe('light');
    expect(classes.has('light')).toBe(true);
    expect(classes.has('dark')).toBe(false);
    expect(attrs.get('data-phone-theme')).toBe('light');
    expect(root.style.colorScheme).toBe('light');

    expect(applyPhoneTheme('dark', root, false)).toBe('dark');
    expect(classes.has('dark')).toBe(true);
    expect(classes.has('light')).toBe(false);
    expect(attrs.get('data-phone-theme')).toBe('dark');
    expect(root.style.colorScheme).toBe('dark');
  });

  it('uses the system preference for system theme', () => {
    const { root, classes, attrs } = fakeRoot();
    expect(applyPhoneTheme('system', root, true)).toBe('dark');
    expect(classes.has('dark')).toBe(true);
    expect(attrs.get('data-phone-theme')).toBe('dark');
  });
});

describe('readPhoneTheme', () => {
  const storage = (raw: string | null) => ({ getItem: (key: string) => (key === 'ultron.settings' ? raw : null) });

  it('reads the saved phone theme', () => {
    expect(readPhoneTheme(storage('{"theme":"light"}'))).toBe('light');
    expect(readPhoneTheme(storage('{"theme":"dark"}'))).toBe('dark');
    expect(readPhoneTheme(storage('{"theme":"system"}'))).toBe('system');
  });

  it('falls back to system for missing or malformed settings', () => {
    expect(readPhoneTheme(storage(null))).toBe('system');
    expect(readPhoneTheme(storage('{oops'))).toBe('system');
    expect(readPhoneTheme(storage('{"theme":"neon"}'))).toBe('system');
  });
});
