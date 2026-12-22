import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { clockSeconds, lineLabels, moveAccuracy, parsePgn, reviewMove, timeSpent, winChance } from './review';
import type { EngineAnalysis, EngineScore } from './engine';

function analysis(fen: string, lines: Array<[EngineScore, string[]]>): EngineAnalysis {
  return {
    fen,
    bestMove: lines[0]?.[1][0] ?? '',
    depth: 12,
    lines: lines.map(([score, pv]) => ({ score, pv, depth: 12 })),
  };
}

function playedMove(fen: string, san: string) {
  const game = new Chess(fen);
  return game.move(san);
}

const cp = (value: number): EngineScore => ({ type: 'cp', value });

describe('winChance', () => {
  it('is 50% at equality and symmetric', () => {
    expect(winChance(0)).toBeCloseTo(50);
    expect(winChance(300) + winChance(-300)).toBeCloseTo(100);
  });
});

describe('reviewMove', () => {
  const fen = 'rnb1kbnr/pppp1ppp/8/3q4/8/2N5/PPPP1PPP/R1BQKBNR w KQkq - 0 4';

  it('marks the engine move as best', () => {
    const move = playedMove(fen, 'Nxd5');
    const review = reviewMove({
      ply: 7,
      move,
      before: analysis(fen, [[cp(900), ['c3d5']], [cp(0), ['d2d3']]]),
      after: analysis(move.after, [[cp(-900), ['c7c6']]]),
    });
    // Taking a free queen is right, but too obvious for "great".
    expect(review.classification).toBe('best');
    expect(review.bestSan).toBe('Nxd5');
  });

  it('calls a big drop a blunder', () => {
    const move = playedMove(fen, 'd3');
    const review = reviewMove({
      ply: 7,
      move,
      before: analysis(fen, [[cp(900), ['c3d5', 'c7c6']], [cp(0), ['d2d3']]]),
      after: analysis(move.after, [[cp(300), ['d5d4']]]),
    });
    expect(review.classification).toBe('blunder');
    expect(review.winBefore).toBeGreaterThan(review.winAfter);
  });

  it('flags a missed mate as a miss', () => {
    const mateFen = '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1';
    const move = playedMove(mateFen, 'h3');
    const review = reviewMove({
      ply: 1,
      move,
      before: analysis(mateFen, [[{ type: 'mate', value: 1 }, ['a1a8']]]),
      after: analysis(move.after, [[cp(-50), ['h7h6']]]),
    });
    expect(review.classification).toBe('miss');
  });

  it.each([
    ['r5kr/pb5p/1p3nBB/2pPq3/6Q1/2N5/PP6/2K2R1R b - - 0 27', 'Nxg4', 'b7c8', -900, 'mistake'],
    ['r5kr/pb5p/1p3nBB/2pPq3/6Q1/2N5/PP6/2K2R1R b - - 0 27', 'Nxg4', 'b7c8', -1200, 'inaccuracy'],
    ['5k2/3pp3/p5p1/qp3p2/3PbQ2/P7/1KrB2PP/3R1R2 w - - 0 25', 'Kb3', 'b2a1', -300, 'blunder'],
  ])('never praises a move that allows mate, even in a lost position (%s %s at %s)', (at, san, best, score, expected) => {
    const move = playedMove(at, san);
    const review = reviewMove({
      ply: 1,
      move,
      before: analysis(at, [[cp(score as number), [best]]]),
      after: analysis(move.after, [[{ type: 'mate', value: 1 }, []]]),
      bookMove: true,
    });
    expect(review.classification).toBe(expected);
  });

  it("doesn't call it nearly perfect to go from lost to hopeless", () => {
    const at = 'r4rk1/pp1n1ppp/2p2q2/3p4/3PbQR1/P6P/4P3/B2K1B2 w - - 1 20';
    const move = playedMove(at, 'Qg3');
    expect(reviewMove({ ply: 1, move, before: analysis(at, [[cp(-887), ['f4f6']]]), after: analysis(move.after, [[cp(1381), ['f6f1']]]) }).classification).toBe('inaccuracy');
  });

  it('measures a repetition against the best other move', () => {
    const { moves, repetition } = parsePgn('[SetUp "1"]\n[FEN "6k1/3Q4/8/8/8/8/8/6K1 b - - 0 1"]\n\n1... Kf8 2. Qd1 Kg8 3. Qd7 Kf8 4. Qd1 Kg8 5. Qd7 1/2-1/2');
    expect(repetition).toBe(true);
    const move = moves.at(-1)!;
    const after = analysis(move.after, [[{ type: 'mate', value: -7 }, ['g8f8']]]);
    const mate = (value: number): EngineScore => ({ type: 'mate', value });
    const thrown = reviewMove({ ply: 9, move, before: analysis(move.before, [[mate(8), ['d1d7']], [mate(9), ['g1f2']]]), after, repetition });
    expect(thrown).toMatchObject({ bestSan: 'Kf2', evalAfter: 0, classification: 'miss' });

    const saved = reviewMove({ ply: 9, move, before: analysis(move.before, [[mate(8), ['d1d7']], [cp(-300), ['g1f2']]]), after, repetition });
    expect(saved).toMatchObject({ bestSan: 'Qd7', evalBefore: 0 });
    expect(['best', 'great']).toContain(saved.classification);
  });

  it('respects book moves', () => {
    const start = new Chess().fen();
    const move = playedMove(start, 'e4');
    const review = reviewMove({
      ply: 1,
      move,
      before: analysis(start, [[cp(30), ['d2d4']]]),
      after: analysis(move.after, [[cp(-25), ['e7e5']]]),
      bookMove: true,
    });
    expect(review.classification).toBe('book');
  });
});

describe('moveAccuracy', () => {
  it('is near 100 for no loss and drops with bigger losses', () => {
    expect(moveAccuracy({ winBefore: 60, winAfter: 60 })).toBeGreaterThan(99);
    expect(moveAccuracy({ winBefore: 60, winAfter: 30 })).toBeLessThan(30);
  });
});

describe('lineLabels', () => {
  it('numbers moves from a black-to-move position', () => {
    const fen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
    expect(lineLabels(fen, ['e5', 'Nf3', 'Nc6'])).toEqual(['1...e5', '2.Nf3', 'Nc6']);
  });
});

describe('clocks', () => {
  it('keeps each clock with its own move when some are missing', () => {
    expect(parsePgn('1. f3 e5 {[%clk 0:09:58]} 2. g4 {[%clk 0:00:05]} Qh4# {[%clk 0:09:56]}').clocks).toEqual([undefined, 598, 5, 596]);
    expect(parsePgn('1. f3 e5').clocks).toEqual([]);
  });

  it('works out time per move, including increments', () => {
    const clocks = ['0:03:00', '0:02:58.5', '0:02:50'].map(clockSeconds);
    expect(timeSpent(clocks, '180+2')).toEqual([2, 3.5, 12]);
    expect(timeSpent(clocks, '1/86400')).toEqual([]);
  });
});
