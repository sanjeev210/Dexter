/**
 * Dexter phone palette: obsidian + ivory + champagne gold.
 * The contrast helpers are pure so tests can verify WCAG readability for both
 * themes and for the light-mode accent blend used by the stylesheet.
 */
export type PhonePalette = {
  bg: string;
  bgDeep: string;
  surface: string;
  surface2: string;
  glass: string;
  glassStrong: string;
  edge: string;
  edgeStrong: string;
  scrim: string;
  text: string;
  muted: string;
  dim: string;
  accent: string;
  accentInk: string;
  warm: string;
  ok: string;
  warn: string;
  danger: string;
};

export const DEXTER_DARK: PhonePalette = {
  bg: '#08090d',
  bgDeep: '#040508',
  surface: '#111218',
  surface2: '#191b23',
  glass: 'rgba(17,18,24,.72)',
  glassStrong: 'rgba(10,11,15,.94)',
  edge: 'rgba(231,191,120,.16)',
  edgeStrong: 'rgba(231,191,120,.30)',
  scrim: 'rgba(2,2,4,.72)',
  text: '#f4eee2',
  muted: '#b8ae9c',
  dim: '#938b7c',
  accent: '#e7bf78',
  accentInk: '#1b1406',
  warm: '#c9a26b',
  ok: '#6fd39a',
  warn: '#f0c36a',
  danger: '#ff8a8a',
};

export const DEXTER_LIGHT: PhonePalette = {
  bg: '#f4efe6',
  bgDeep: '#fbf8f1',
  surface: '#fffdf8',
  surface2: '#ebe4d8',
  glass: 'rgba(255,253,248,.82)',
  glassStrong: 'rgba(255,253,248,.96)',
  edge: 'rgba(43,34,20,.14)',
  edgeStrong: 'rgba(43,34,20,.26)',
  scrim: 'rgba(26,20,12,.45)',
  text: '#1b1710',
  muted: '#564d3f',
  dim: '#6a6051',
  accent: '#7a5210',
  accentInk: '#fffaf0',
  warm: '#7a4a1e',
  ok: '#166a43',
  warn: '#7a4e00',
  danger: '#aa2135',
};

/** Brand gold used as the default accent across dark and light phone themes. */
export const DEXTER_GOLD = DEXTER_DARK.accent;
export const DEXTER_SPLASH = {
  core: '#fff4dc',
  gold: DEXTER_DARK.accent,
  bronze: '#8a5a18',
} as const;

/** How much raw accent survives the light-theme darkening mix (rest is ink). */
export const LIGHT_ACCENT_MIX = 0.42;
export const LIGHT_ACCENT_INK = '#241605';

export function hexRgb(hex: string): [number, number, number] | null {
  const raw = hex.trim().replace(/^#/, '');
  const full = raw.length === 3 ? raw.split('').map((c) => c + c).join('') : raw;
  if (!/^[0-9a-f]{6}$/i.test(full)) return null;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as [number, number, number];
}

function channelLuminance(v: number): number {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** WCAG relative luminance of a #rgb/#rrggbb colour (0 = black, 1 = white). */
export function luminance(hex: string): number {
  const rgb = hexRgb(hex);
  if (!rgb) return 0;
  return 0.2126 * channelLuminance(rgb[0]) + 0.7152 * channelLuminance(rgb[1]) + 0.0722 * channelLuminance(rgb[2]);
}

/** WCAG contrast ratio between two solid colours (1..21). */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Linear mix of two #rrggbb colours; `amount` is the share of `a`. */
export function blendHex(a: string, b: string, amount: number): string {
  const ra = hexRgb(a) ?? [0, 0, 0];
  const rb = hexRgb(b) ?? [0, 0, 0];
  const t = Math.min(1, Math.max(0, amount));
  return `#${ra
    .map((c, i) => Math.round(c * t + rb[i] * (1 - t)).toString(16).padStart(2, '0'))
    .join('')}`;
}

/** The accent a light-theme phone renders for a raw brand accent. */
export function lightAccent(raw: string): string {
  return blendHex(raw, LIGHT_ACCENT_INK, LIGHT_ACCENT_MIX);
}
