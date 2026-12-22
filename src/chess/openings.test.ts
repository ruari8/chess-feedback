import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { OpeningBook } from './openings';

const book = new OpeningBook(JSON.parse(readFileSync(new URL('../../public/openings.json', import.meta.url), 'utf8')));

function movesOf(sans: string[]) {
  const game = new Chess();
  sans.forEach((san) => game.move(san));
  return game.history({ verbose: true });
}

describe('OpeningBook', () => {
  it('names a Najdorf and finds where theory ended', () => {
    const moves = movesOf(['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6', 'a3', 'h5']);
    const report = book.report(new Chess().fen(), moves, 'b')!;

    expect(report.opening?.name).toMatch(/Najdorf/);
    expect(report.exit?.color).toBe('w');
    expect(report.decisions[0]).toMatchObject({ ply: 2, san: 'c5', inBook: true });
  });

  it("offers the main defences against 1.e4 for Black's first move", () => {
    const moves = movesOf(['e4', 'g5', 'd4']);
    const report = book.report(new Chess().fen(), moves, 'b')!;
    const first = report.decisions[0];
    const options = first.alternatives.slice(0, 5).map((alt) => alt.san);

    expect(options).toEqual(expect.arrayContaining(['e5', 'c5']));
    expect(first.alternatives.find((alt) => alt.san === 'c5')?.opening.name).toBe('Sicilian Defense');
  });

  it('reports the player leaving theory', () => {
    const moves = movesOf(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Qh4']);
    const report = book.report(new Chess().fen(), moves, 'b')!;
    expect(report.exit).toMatchObject({ color: 'b', san: 'Qh4' });
    expect(report.decisions.at(-1)).toMatchObject({ san: 'Qh4', inBook: false });
  });

  it('skips games from a custom position', () => {
    expect(book.report('8/8/8/8/8/8/4k3/4K3 w - - 0 1', [], 'w')).toBeNull();
  });
});
