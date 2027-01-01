import { describe, expect, it } from 'vitest';
import {
  blendHex,
  contrastRatio,
  DEXTER_DARK,
  DEXTER_GOLD,
  DEXTER_LIGHT,
  hexRgb,
  lightAccent,
  luminance,
} from './phonePalette';

describe('colour helpers', () => {
  it('parses hex colours and computes WCAG luminance', () => {
    expect(hexRgb('#fff')).toEqual([255, 255, 255]);
    expect(hexRgb('#08090d')).toEqual([8, 9, 13]);
    expect(hexRgb('rgba(0,0,0,.5)')).toBeNull();
    expect(luminance('#000000')).toBe(0);
    expect(luminance('#ffffff')).toBeCloseTo(1, 5);
  });

  it('computes contrast ratios and linear blends', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 1);
    expect(contrastRatio('#777777', '#777777')).toBeCloseTo(1, 5);
    expect(blendHex('#ffffff', '#000000', 0.5)).toBe('#808080');
    expect(blendHex('#e7bf78', '#241605', 0.42)).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe('Dexter premium palette contrast', () => {
  const pairs = (p: typeof DEXTER_DARK): Array<[string, string, string, number]> => [
    ['body text', p.text, p.bg, 7],
    ['muted text', p.muted, p.bg, 4.5],
    ['dim text', p.dim, p.bg, 4.5],
    ['surface text', p.text, p.surface, 7],
    ['surface muted', p.muted, p.surface, 4.5],
    ['accent on background', p.accent, p.bg, 4.5],
    ['accent on surface', p.accent, p.surface, 4.5],
    ['accent button ink', p.accentInk, p.accent, 4.5],
    ['ok status', p.ok, p.bg, 4.5],
    ['warn status', p.warn, p.bg, 4.5],
    ['danger status', p.danger, p.bg, 4.5],
    ['warm status', p.warm, p.bg, 4.5],
  ];

  it('meets readable contrast in the obsidian dark theme', () => {
    for (const [name, fg, bg, min] of pairs(DEXTER_DARK)) {
      expect(contrastRatio(fg, bg), name).toBeGreaterThanOrEqual(min);
    }
  });

  it('meets readable contrast in the ivory light theme', () => {
    for (const [name, fg, bg, min] of pairs(DEXTER_LIGHT)) {
      expect(contrastRatio(fg, bg), name).toBeGreaterThanOrEqual(min);
    }
  });

  it('keeps light-mode accent controls and the default gold readable', () => {
    // Light theme renders the selected raw accent darkened for contrast.
    const goldInLight = contrastRatio(lightAccent(DEXTER_GOLD), DEXTER_LIGHT.bg);
    expect(goldInLight).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(lightAccent(DEXTER_GOLD), DEXTER_LIGHT.surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(DEXTER_GOLD, DEXTER_DARK.bg)).toBeGreaterThanOrEqual(7);
    expect(contrastRatio(DEXTER_LIGHT.accentInk, DEXTER_LIGHT.accent)).toBeGreaterThanOrEqual(4.5);
  });
});
