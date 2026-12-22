import { existsSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { pieceSets, themes } from './look';

const css = readFileSync('src/themes.css', 'utf8');
const tokensOf = (id: string) => {
  const block = css.match(new RegExp(`\\[data-theme='${id}'\\] \\{([^}]*)\\}`))?.[1] ?? '';
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value]));
};

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const value = parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

/** Text or mark, what it sits on, and the least contrast it needs. */
const pairs: Array<[string, string, number]> = [
  ['ink', 'ground', 7],
  ['ink', 'raised', 7],
  ['soft', 'ground', 4.5],
  ['soft', 'floor', 4.5],
  ['dim', 'floor', 3],
  ['accent', 'ground', 4.5],
  ['accent', 'floor', 4.5],
  ['on-accent', 'accent', 4.5],
  ['on-accent', 'accent-press', 4.5],
  ['warn', 'ground', 4.5],
  ['warn', 'floor', 4.5],
  ...['mistake', 'blunder', 'brilliant', 'great'].flatMap((mark): Array<[string, string, number]> => [[mark, 'ground', 3], [mark, 'floor', 3]]),
  ['eval-white', 'eval-black', 7],
  ['square-light', 'square-dark', 1.6],
];

describe('looks', () => {
  const names = Object.keys(tokensOf('mamba')).sort();

  it.each(themes)('$name sets every colour, and its text can be read', ({ id, ground, pieces }) => {
    const tokens = tokensOf(id);
    expect(Object.keys(tokens).sort()).toEqual(names);
    expect(tokens.ground).toBe(ground);
    expect(pieceSets.map((set) => set.id)).toContain(pieces);
    const weak = pairs.filter(([mark, on, least]) => contrast(tokens[mark], tokens[on]) < least);
    expect(weak.map(([mark, on]) => `${mark} on ${on}: ${contrast(tokens[mark], tokens[on]).toFixed(2)}`)).toEqual([]);
  });

  it.each(pieceSets)('$name has all twelve pieces', ({ id }) => {
    const styles = readFileSync(`src/assets/pieces/${id}/set.css`, 'utf8');
    expect(styles).toContain(`[data-pieces='${id}']`);
    for (const color of 'wb') {
      for (const type of 'KQRBNP') {
        expect(existsSync(`src/assets/pieces/${id}/${color}${type}.svg`)).toBe(true);
        expect(styles).toContain(`--${color}${type}: url('./${color}${type}.svg')`);
      }
    }
  });

  describe('saved choice', () => {
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.resetModules();
    });
    const load = async (saved: string | null) => {
      vi.resetModules();
      vi.stubGlobal('localStorage', { getItem: () => saved });
      return (await import('./look')).look.get();
    };

    it('comes back on the next visit', async () => {
      const theme = themes.at(-1)!.id;
      const pieces = pieceSets.at(-1)!.id;
      expect(await load(JSON.stringify({ theme, pieces }))).toEqual({ theme, pieces });
    });

    it.each([null, 'not json', 'null', '{"theme":"gone","pieces":"gone"}'])('falls back to the default for %s', async (saved) => {
      expect(await load(saved)).toEqual({ theme: themes[0].id, pieces: null });
    });
  });
});
