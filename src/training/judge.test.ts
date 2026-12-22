import { Chess } from 'chess.js';
import { describe, expect, it, vi } from 'vitest';
import { reviewMove } from '../chess/review';
import type { EngineScore } from '../chess/engine';

const analyze = vi.fn();
vi.mock('../data/reviewer', () => ({ liveEngine: () => ({ analyze }) }));

import { explainPuzzleMiss, judgeRetry } from './judge';

const fen = '6k1/5ppp/8/8/4R3/8/r4PPP/6K1 w - - 0 1';
const { signal } = new AbortController();
const result = (at: string, score: EngineScore, pv: string[]) => ({ fen: at, bestMove: pv[0], depth: 15, lines: [{ score, pv, depth: 15 }] });

describe('judging a move', () => {
  const move = new Chess(fen).move('Rg4');
  const before = result(fen, { type: 'mate', value: 1 }, ['e4e8']);
  const after = result(move.after, { type: 'mate', value: 1 }, ['a2a1']);

  it('warns about the mate a wrong puzzle move allows', async () => {
    analyze.mockResolvedValueOnce(before).mockResolvedValueOnce(after);
    expect(await explainPuzzleMiss(fen, 'e4g4', signal)).toEqual({ text: 'After Rg4, Ra1# is checkmate.', replyUci: 'a2a1' });
  });

  it('recognises the move from the game without asking the engine', async () => {
    analyze.mockClear();
    const verdict = await judgeRetry(reviewMove({ ply: 1, move, before, after }), 'e4g4', signal);
    expect(verdict).toMatchObject({ result: 'wrong', headline: "That's what you played", text: 'After Rg4, Ra1# is checkmate.' });
    expect(analyze).not.toHaveBeenCalled();
  });
});
