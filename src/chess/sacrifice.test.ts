import { Chess } from 'chess.js';
import { describe, expect, it, vi } from 'vitest';
import { findChance } from './chance';
import type { AnalyzeOptions, EngineAnalysis } from './engine';
import { reviewMove } from './review';
import { sacrificeOf, sacrifices } from './sacrifice';

/** White is about to play Légal's trick. */
const legal = 'rn1qkbnr/ppp2p1p/3p2p1/4p3/2B1P1b1/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 0 5';
const greekGift = 'rnbq1rk1/pppnbppp/4p3/3pP3/3P4/3B1N2/PPP2PPP/RNBQK2R w KQ - 0 7';

describe('sacrifices', () => {
  it('sees the queen left behind', () => {
    expect(sacrificeOf(legal, 'f3e5', ['g4d1', 'c4f7', 'e8e7', 'c3d5'])).toEqual({ piece: 'Q', square: 'd1', cost: 5 });
  });

  it('sees the piece that moved', () => {
    expect(sacrificeOf(greekGift, 'd3h7', ['g8h7', 'f3g5'])).toEqual({ piece: 'B', square: 'h7', cost: 2 });
  });

  it('counts a piece that could have run instead', () => {
    // The knight on f4 is attacked, and goes to a worse square on purpose.
    expect(sacrificeOf('r4r1k/pp2p1bp/2n3p1/q2Bp3/3p1N2/5Q2/PPP2PPP/R4RK1 w - - 1 17', 'f4g6', ['h7g6', 'f3h3'])?.square).toBe('g6');
  });

  it('keeps one that wins the piece back with a fork later on', () => {
    expect(sacrificeOf('3R4/5p1p/p4pk1/P2b1N2/1p4P1/3r4/5PKP/8 w - - 0 35', 'd8d5', ['d3d5', 'f5e7', 'g6g5', 'e7d5'])?.piece).toBe('R');
  });

  it('counts a defended piece, whether or not it gets taken', () => {
    // Rook for bishop on e6, then a knight a pawn can take on d5.
    expect(sacrificeOf('r5k1/3b2pp/8/5P2/8/8/5PPP/4R1K1 w - - 0 1', 'e1e6')?.square).toBe('e6');
    expect(sacrificeOf('r5k1/5ppp/4p3/8/4P3/2N5/5PPP/6K1 w - - 0 1', 'c3d5', ['g8f8'])?.square).toBe('d5');
  });

  it('leaves out trades, retreats and lost pieces', () => {
    const start = new Chess();
    for (const san of ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6']) start.move(san);
    expect(sacrificeOf(start.fen(), 'b5c6', ['d7c6'])).toBeNull();
    expect(sacrificeOf(start.fen(), 'b5a4')).toBeNull();
    // A queen for a rook and a bishop, then knight for knight.
    expect(sacrificeOf('r5k1/1p3pp1/3b1n1p/p3q3/PnP5/1Q2BN1P/1P3PP1/R3rNK1 b - - 4 25', 'e5e3', ['b3e3', 'e1a1'])).toBeNull();
    expect(sacrificeOf('r5k1/1p3pp1/3b1n1p/p3q3/PnP5/1Q2BN1P/1P3PP1/R3rNK1 b - - 4 25', 'e5e3', ['b3e3', 'e1e3', 'f1e3'])).toBeNull();
    expect(sacrificeOf('r2qkb1r/pppb1pp1/3p1n1p/8/2nNPB2/2N5/PPP1QPPP/R3K2R b KQkq - 1 10', 'c7c5', ['e2c4', 'c5d4', 'c4d4'])).toBeNull();
    // The cornered knight is lost wherever it goes, so pushing a pawn gives nothing up.
    expect(sacrificeOf('N1r3k1/p4ppp/1p6/8/8/8/5PPP/6K1 w - - 0 1', 'h2h3')).toBeNull();
  });

  it('leaves out what a fork was winning anyway', () => {
    expect(sacrificeOf('3r2k1/1bq1b1p1/pp2N2p/4pp2/P7/2P1P2P/1Q2BPP1/2R3K1 b - - 1 25', 'c7c6', ['e2f3', 'c6e6'])).toBeNull();
  });

  it('leaves out pieces that cannot be taken, and bare kings', () => {
    // The rook gives check, so there is no time for ...Rxa1.
    expect(sacrificeOf('r5k1/8/8/8/8/8/4R3/B5K1 w - - 0 1', 'e2e8')?.square).not.toBe('a1');
    expect(sacrificeOf('8/8/8/8/1R2N3/4k3/8/2K5 w - - 1 51', 'e4f2')).toBeNull();
  });
});

describe('a repetition', () => {
  it('is never brilliant, since nobody gets to take anything', () => {
    const fen = 'r5k1/3b2pp/8/5P2/8/8/5PPP/4R1K1 w - - 0 1';
    const move = new Chess(fen).move('Re6');
    const at = (position: string, pv: string[]): EngineAnalysis => ({ fen: position, bestMove: pv[0], depth: 16, lines: [{ score: { type: 'cp', value: 0 }, depth: 16, pv }] });
    const review = (repetition: boolean) => reviewMove({ ply: 1, move, before: at(fen, ['e1e6']), after: at(move.after, ['g8f8']), repetition }).classification;
    expect(review(false)).toBe('brilliant');
    expect(review(true)).not.toBe('brilliant');
  });
});

describe('finding a chance', () => {
  const line = (cp: number, ...pv: string[]) => ({ score: { type: 'cp' as const, value: cp }, depth: 16, pv });
  const analysis = (...lines: EngineAnalysis['lines']): EngineAnalysis => ({ fen: legal, bestMove: lines[0].pv[0], depth: 16, lines });
  const search = { depth: 16, nodes: 250_000 };
  const mate = ['f3e5', 'g4d1', 'c4f7', 'e8e7', 'c3d5'];

  it('finds a sacrifice as good as the quiet best move', async () => {
    const analyze = vi.fn((_fen: string, options: AnalyzeOptions) => Promise.resolve(analysis(line(options.multiPv === 1 ? 118 : 90, ...mate))));
    const chance = await findChance(legal, analysis(line(120, 'h2h3'), line(80, 'd2d3')), analyze, search);
    expect(chance).toMatchObject({ uci: 'f3e5', san: 'Nxe5', pv: mate });
    expect(analyze.mock.calls[0][1].searchMoves).toEqual(sacrifices(legal));
  });

  it('turns down one that does not hold up', async () => {
    const analyze = vi.fn((_fen: string, options: AnalyzeOptions) => Promise.resolve(analysis(line(options.multiPv === 1 ? 20 : 110, ...mate))));
    expect(await findChance(legal, analysis(line(120, 'h2h3'), line(80, 'd2d3')), analyze, search)).toBeNull();
  });

  it('survives an engine that comes back with nothing', async () => {
    const known = analysis(line(0, 'h2h3'), line(-10, 'd2d3'));
    expect(await findChance(legal, known, () => Promise.resolve({ ...known, lines: [line(0)] }), search)).toBeNull();
    const analyze = (_fen: string, options: AnalyzeOptions) => Promise.resolve({ ...known, lines: options.multiPv === 1 ? [] : [line(0, ...mate)] });
    expect(await findChance(legal, known, analyze, search)).toBeNull();
  });

  it('does not look when nothing needs giving up', async () => {
    const analyze = vi.fn();
    expect(await findChance(legal, analysis(line(1500, 'h2h3'), line(1200, 'd2d3')), analyze, search)).toBeNull();
    expect(await findChance(legal, analysis(line(-300, 'h2h3'), line(-400, 'd2d3')), analyze, search)).toBeNull();
    expect(analyze).not.toHaveBeenCalled();
  });
});
