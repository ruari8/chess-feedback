import { Chess } from 'chess.js';
import { describe, expect, it, vi } from 'vitest';
import { reviewMove } from '../chess/review';
import type { EngineScore } from '../chess/engine';

const analyze = vi.fn();
vi.mock('../data/reviewer', () => ({ liveEngine: () => ({ analyze }) }));

import { explainPuzzleMiss, judgeHunt, judgeRetry } from './judge';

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

  it('does not name the answer when the wrong piece takes', async () => {
    // Bxe5 wins the knight. Nxe5 does too, but leaves the bishop on e2 behind.
    const at = '6k1/8/8/4n3/5Bb1/5N2/4B3/6K1 w - - 0 1';
    const [king, knight] = [new Chess(at).move('Kf1'), new Chess(at).move('Nxe5')];
    const original = reviewMove({
      ply: 1,
      move: king,
      before: result(at, { type: 'cp', value: 150 }, ['f4e5', 'g4f3', 'e2f3']),
      after: result(king.after, { type: 'cp', value: 300 }, ['e5f3', 'e2f3', 'g4f3']),
    });
    analyze.mockResolvedValueOnce(result(knight.after, { type: 'cp', value: 0 }, ['g4e2', 'g1f2', 'e2b5']));
    const verdict = await judgeRetry(original, 'f3e5', signal);
    expect(verdict).toMatchObject({ result: 'better', replyUci: 'g4e2' });
    expect(verdict.text).toBe("Nxe5 lets the chance go. There's something much stronger.");
  });
});

describe('hunting for a sacrifice', () => {
  const legal = 'rn1qkbnr/ppp2p1p/3p2p1/4p3/2B1P1b1/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 0 5';
  const chance = { uci: 'f3e5', san: 'Nxe5', pv: ['f3e5', 'g4d1', 'c4f7', 'e8e7', 'c3d5'], win: 62 };
  const quiet = new Chess(legal).move('h3');
  const before = result(legal, { type: 'cp', value: 120 }, ['h2h3']);
  const played = reviewMove({ ply: 9, move: quiet, before, after: result(quiet.after, { type: 'cp', value: -120 }, ['g4f3']), chance });

  it('celebrates the sacrifice and explains it', async () => {
    const verdict = await judgeHunt(played, chance, 'f3e5', signal);
    expect(verdict).toMatchObject({ result: 'best', headline: 'Brilliant!' });
    expect(verdict.text).toBe("Nxe5 leaves your queen on d1 to be taken, on purpose. Take it, and it's mate: Bxd1 Bxf7+ Ke7 Nd5#.");
  });

  it('gives other good moves credit and keeps looking', async () => {
    expect(await judgeHunt(played, chance, 'h2h3', signal)).toMatchObject({ result: 'better', headline: 'Strong, but not the brilliant one' });
    const other = new Chess(legal).move('d3');
    analyze.mockResolvedValueOnce(result(other.after, { type: 'cp', value: -115 }, ['g8f6']));
    expect(await judgeHunt(played, chance, 'd2d3', signal)).toMatchObject({ result: 'better' });
  });

  it('accepts another sacrifice that works just as well', async () => {
    const other = new Chess(legal).move('Bxf7+');
    analyze.mockResolvedValueOnce(result(other.after, { type: 'cp', value: -118 }, ['e8f7', 'f3e5', 'e5e8']));
    expect(await judgeHunt(played, chance, 'c4f7', signal)).toMatchObject({ result: 'best', headline: 'Brilliant!', pv: ['c4f7', 'e8f7', 'f3e5', 'e5e8'] });
  });
});
