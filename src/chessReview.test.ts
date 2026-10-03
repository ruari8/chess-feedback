import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { classifyMove, formatLine, moveAccuracy, winChance } from './chessReview';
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

describe('classifyMove', () => {
  const fen = 'rnb1kbnr/pppp1ppp/8/3q4/8/2N5/PPPP1PPP/R1BQKBNR w KQkq - 0 4';

  it('marks the engine move as best', () => {
    const move = playedMove(fen, 'Nxd5');
    const review = classifyMove({
      ply: 7,
      move,
      before: analysis(fen, [[cp(900), ['c3d5']], [cp(0), ['d2d3']]]),
      after: analysis(move.after, [[cp(-900), ['c7c6']]]),
    });
    expect(review.classification).toBe('great');
    expect(review.bestMoveSan).toBe('Nxd5');
  });

  it('calls a big drop a blunder and explains the better move', () => {
    const move = playedMove(fen, 'd3');
    const review = classifyMove({
      ply: 7,
      move,
      before: analysis(fen, [[cp(900), ['c3d5', 'c7c6']], [cp(0), ['d2d3']]]),
      after: analysis(move.after, [[cp(0), ['d5d4']]]),
    });
    expect(review.classification).toBe('blunder');
    expect(review.note).toContain('Better was Nxd5, winning the queen');
    expect(review.winBefore).toBeGreaterThan(review.winAfter);
  });

  it('flags a missed mate', () => {
    const mateFen = '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1';
    const move = playedMove(mateFen, 'h3');
    const review = classifyMove({
      ply: 1,
      move,
      before: analysis(mateFen, [[{ type: 'mate', value: 1 }, ['a1a8']]]),
      after: analysis(move.after, [[cp(-50), ['h7h6']]]),
    });
    expect(review.classification).toBe('missed mate');
  });

  it('respects book moves', () => {
    const start = new Chess().fen();
    const move = playedMove(start, 'e4');
    const review = classifyMove({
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

describe('formatLine', () => {
  it('numbers moves from a black-to-move position', () => {
    const fen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
    expect(formatLine(fen, ['e5', 'Nf3', 'Nc6'])).toBe('1...e5 2.Nf3 Nc6');
  });
});
