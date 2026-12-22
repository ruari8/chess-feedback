import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { describeIdea, explainMove, materialName } from './coach';
import type { EngineAnalysis, EngineScore } from './engine';
import { reviewMove } from './review';

const cp = (value: number): EngineScore => ({ type: 'cp', value });

const mate = (value: number): EngineScore => ({ type: 'mate', value });

function review(fen: string, san: string, best: [EngineScore, string[]], reply: [EngineScore, string[]], extra: { bookMove?: boolean; repetition?: boolean } = {}) {
  const move = new Chess(fen).move(san);
  const analysis = (at: string, [score, pv]: [EngineScore, string[]]): EngineAnalysis => ({
    fen: at,
    bestMove: pv[0] ?? '',
    depth: 16,
    lines: pv.length ? [{ score, pv, depth: 16 }] : [],
  });
  return reviewMove({ ...extra, ply: 1, move, before: analysis(fen, best), after: analysis(move.after, reply) });
}

// Positions below are from real games.
describe('explainMove', () => {
  it('says when a piece was already attacked and got ignored', () => {
    const move = review(
      'r2qkb1r/pppb1pp1/3p1n1p/8/2nNPB2/2N5/PPP1QPPP/R3K2R b KQkq - 1 10',
      'Be7',
      [cp(250), ['c4e5']],
      [cp(200), ['e2c4']],
    );
    const { headline, tag, body } = explainMove(move, 'b');
    expect(headline).toBe('Left the knight hanging');
    expect(tag).toBe('ignored-threat');
    expect(body[0]).toContain('Your knight on c4 was already under attack from the queen');
  });

  it('names the fork that punishes a move', () => {
    const move = review('4k3/8/8/8/1n6/8/3P1PPP/R3K3 w - - 0 1', 'h3', [cp(200), ['e1d1']], [cp(400), ['b4c2', 'e1e2', 'c2a1']]);
    expect(explainMove(move, 'w')).toMatchObject({
      headline: 'Walked into a fork',
      tag: 'allowed-fork',
      theme: 'fork',
      body: expect.arrayContaining(['Nc2+ forks your king and rook. It costs you a rook.']),
    });
  });

  it('credits the piece that does the damage, not one that gets taken straight back', () => {
    const move = review(
      'rn1q1rk1/pbp1ppbp/1p4p1/3nP3/8/2NB1N1P/PPPB1PP1/R2QK2R w KQ - 1 10',
      'Be4',
      [cp(30), ['d1e2']],
      [cp(500), ['d5c3', 'd2c3', 'd8d1', 'a1d1', 'b7e4']],
    );
    const { headline, tag, theme } = explainMove(move, 'w');
    expect(headline).toBe('Allowed a discovered attack');
    expect([tag, theme]).toEqual(['allowed-tactic', 'discoveredAttack']);
  });

  it('calls out stalemate in a won game', () => {
    const move = review('8/8/R7/p7/3k4/2NP4/PPP2P2/6K1 w - - 3 37', 'Rxa5', [cp(1200), ['a6g6']], [cp(0), []]);
    expect(move.evalAfter).toBe(0);
    expect(explainMove(move, 'w')).toMatchObject({ headline: 'Stalemate', tag: 'stalemate' });
  });

  it('spots a free piece that was not taken', () => {
    const move = review(
      'r5k1/1p3pp1/3b1n1p/p3q3/PnPN4/1Q2B2P/1P3PP1/R3rNK1 w - - 3 25',
      'Nf3',
      [cp(600), ['a1e1']],
      [cp(200), ['e5e2']],
    );
    expect(explainMove(move, 'b')).toMatchObject({ headline: 'Missed a free rook', tag: 'missed-capture' });
    expect(explainMove(move, 'w').body[0]).toMatch(/^Their rook on e1/);
  });

  it('never passes off a losing book move as a good one', () => {
    const fen = 'rnbqkbnr/pppp1ppp/8/4p3/8/5P2/PPPPP1PP/RNBQKBNR w KQkq - 0 2';
    const move = review(fen, 'g4', [cp(-67), ['b1c3']], [mate(1), ['d8h4']], { bookMove: true });
    expect(move.classification).toBe('blunder');
    expect(explainMove(move, 'w')).toMatchObject({ headline: 'Allowed mate next move', tag: 'allowed-mate' });

    const known = review(fen, 'Nh3', [cp(-20), ['b1c3']], [cp(40), ['d7d5']], { bookMove: true });
    expect(known.classification).toBe('book');
    expect(explainMove(known, 'w').body.join(' ')).not.toContain("engine's choice");
  });

  it('says so when a missed mate also allows one', () => {
    const move = review('6k1/5ppp/8/8/4R3/8/r4PPP/6K1 w - - 0 1', 'Rg4', [mate(1), ['e4e8']], [mate(1), ['a2a1']]);
    expect(move.classification).toBe('blunder');
    expect(explainMove(move, 'w').body).toContain('After Rg4, Ra1# is checkmate.');
  });

  it('explains a new queen that is taken straight away', () => {
    const move = review('1r4k1/P4pp1/7p/8/8/7P/5PP1/6K1 w - - 0 1', 'a8=Q', [cp(900), ['a7b8q']], [cp(500), ['b8a8']]);
    expect(explainMove(move, 'w')).toMatchObject({ headline: 'Lost the new queen', body: expect.arrayContaining(['a8=Q makes a queen, but Rxa8 takes it straight away.']) });
  });

  it('counts an en passant capture as a pawn won', () => {
    const move = review('8/2p5/1k6/3pP3/5K2/8/8/8 w - d6 0 25', 'exd6', [cp(900), ['e5e6', 'b6c6', 'e6e7', 'c6d7', 'f4f5', 'd5d4', 'f5f6']], [cp(0), ['c7d6']]);
    expect(explainMove(move, 'w').headline).not.toMatch(/hung|lost/i);
  });

  it('treats a repetition that ends the game as a draw, whatever the engine sees next', () => {
    const fen = '6k1/5ppp/8/8/7R/8/r4PPP/6K1 w - - 8 5';
    const move = review(fen, 'Rg4', [cp(300), ['h4h1']], [mate(1), ['a2a1']], { repetition: true });
    expect(move).toMatchObject({ evalAfter: 0, replyPv: [] });
    expect(explainMove(move, 'w').headline).toBe('Drew by repetition');
  });

  it('explains a loss to a pawn that gets through', () => {
    const move = review(
      '6k1/6p1/4p3/2p1q1N1/p1P5/3Q3P/6PK/8 w - - 4 37',
      'Qg3',
      [cp(0), ['h2g1']],
      [cp(700), ['e5g3', 'h2g3', 'a4a3', 'g5e4', 'a3a2', 'e4d6', 'a2a1q']],
    );
    const { headline, body, theme } = explainMove(move, 'w');
    expect([headline, theme]).toEqual(['Let a pawn through', 'promotion']);
    expect(body[0]).toBe('After Qxg3+, best play ends with their pawn becoming a queen on a1.');
  });

  it('still calls it a fork when a cornered target takes the forking pawn', () => {
    const fen = 'r3k2r/ppp2ppp/2n5/q1b5/4P3/2P4P/PP2QPB1/RNB2RK1 w kq - 5 14';
    const move = review(fen, 'Be3', [cp(300), ['b2b4', 'c5b4', 'c3b4', 'c6b4']], [cp(0), ['c5e3', 'e2e3', 'a5b6']]);
    expect(explainMove(move, 'w')).toMatchObject({ headline: 'Missed a fork', body: ['b4 forks their queen and bishop, winning a bishop for two pawns.'] });
  });

  it("doesn't call a queen trade a fork", () => {
    const fen = 'r2qk2r/1pp2ppp/p3b3/4P3/1b2n3/2N2N2/PPP2PPP/R2QKB1R w KQkq - 1 12';
    const move = review(fen, 'a3', [cp(0), ['d1d8']], [cp(400), ['d8d1', 'a1d1', 'e4c3', 'd1d3', 'e6c4', 'a3b4', 'c4d3']]);
    expect(explainMove(move, 'w').headline).not.toMatch(/fork/);
  });

  it('calls a check a check, even when the point is what follows', () => {
    const move = review('2k2rr1/1p1q3p/1p2p3/1NbpQ3/P1p2P2/6P1/6KP/R4R2 b - - 0 31', 'Rf5', [cp(0), ['d7g7']], [cp(600), ['b5a7', 'c8d8', 'e5b8', 'd8e7', 'b8g8']]);
    const { body } = explainMove(move, 'b');
    expect(body[0]).toContain('Na7+');
    expect(body[0]).not.toContain('quiet');
  });

  it("doesn't call one half of a trade a free piece", () => {
    const move = review(
      '4r1k1/pp2qppp/2p5/2bN3P/3Q2n1/1P2P3/1P1K2P1/R3R3 b - - 0 23',
      'Bxd4',
      [cp(500), ['c6d5', 'd4g4', 'c5b4', 'd2d3', 'b4e1', 'a1e1']],
      [cp(0), ['d5e7', 'e8e7', 'e3d4']],
    );
    const { headline, body } = explainMove(move, 'b');
    expect(headline).toBe('Missed a way to win a rook for a bishop');
    expect(body.join(' ')).not.toMatch(/knight/);
  });

  it("doesn't call a queen that is about to be traded a fork", () => {
    expect(describeIdea('r2qk2r/1pp2ppp/p3b3/4P3/1b2n3/2N2N2/PPP2PPP/R2QKB1R w KQkq - 1 12', 'd1d8', { you: 'w' })?.text).toBe('trades off their queen');
  });

  it('only says a capture comes next when it can be played next', () => {
    const line = ['b6d4', 'f3d4', 'e4d2', 'b3d3', 'd2f1', 'h2h3', 'f1d2', 'd3d2', 'g8h8', 'd4c6'];
    const move = review('r4rk1/3q1ppp/1b1p4/p2P4/1p1Nn3/1Q3N2/P4PPP/R4RK1 b - - 1 17', 'f6', [cp(504), line], [cp(-184), ['b3d3', 'e4c3']]);
    expect(explainMove(move, 'b').body[0]).toMatch(/^Bxd4 wins .*\. The line runs Bxd4 Nxd4 Nd2 Qd3 Nxf1\.$/);
  });

  it('follows an exchange to its end before counting', () => {
    const reply = ['f8a3', 'b2a3', 'f5f6', 'a1b1', 'd5c3', 'c1b2', 'c3d1', 'b2f6', 'g8f6', 'b1d1'];
    const move = review('r1b1kbnr/pppp1ppp/8/3n1q2/8/N4N2/PPP1PPPP/R1BQKB1R w KQkq - 0 7', 'Ng1', [cp(88), ['a3b5', 'c7c6']], [cp(138), reply]);
    const { headline, body } = explainMove(move, 'w');
    expect(`${headline} ${body.join(' ')}`).not.toMatch(/wins|loses/i);
  });

  it("doesn't call it winning a piece when more is lost straight after", () => {
    const line = ['e5d4', 'f3a8', 'd8c7', 'a8e4', 'f8e7', 'e3d4', 'b8c6', 'c1f4'];
    const move = review('rnbqkbnr/p4ppp/8/4p3/PpPN4/4PQ2/5PPP/RNB1KB1R b KQkq - 1 9', 'exd4', [cp(-251), line], [cp(227), line.slice(1)]);
    expect(explainMove(move, 'b')).toMatchObject({ headline: 'Best move', body: ['exd4 takes their knight.'] });
  });

  it("doesn't praise throwing away more in a lost position", () => {
    const move = review('Bn4k1/p1p2ppp/1p6/8/2q2P2/P7/5QPP/4RRK1 b - - 3 21', 'h6', [cp(-1025), ['b8d7', 'e1e8']], [cp(1627), ['e1e8', 'g8h7', 'a8e4', 'c4e4', 'e8e4', 'c7c5', 'f2d2']]);
    expect(move.classification).toBe('inaccuracy');
    expect(explainMove(move, 'b').body[0]).toContain('a queen for a bishop');
  });

  it('says which piece should have taken', () => {
    const move = review('2kr1b1r/pp1n1ppp/2p1pn2/3N4/8/1P3NP1/PB1PPPB1/2KR3R b - - 0 13', 'Nxd5', [cp(250), ['e6d5', 'd2d3', 'f8d6']], [cp(-20), ['b2g7', 'h8g8']]);
    expect(explainMove(move, 'b')).toMatchObject({ headline: 'Took with the wrong piece', body: expect.arrayContaining(['Taking the knight on d5 is right, but exd5 is the way to do it.']) });
  });

  it('says when an unavoidable mate was brought forward', () => {
    const move = review('2k2b1r/pp3ppp/1n6/BN2p1P1/2Q1Nn1P/8/PP3P2/2KR4 b - - 0 24', 'Nxc4', [mate(-5), ['f8c5']], [mate(1), ['d1d8']]);
    expect(move.classification).toBe('inaccuracy');
    expect(explainMove(move, 'b')).toMatchObject({ headline: 'Mate comes sooner', body: ['After Nxc4, Rd8# is checkmate.', 'Mate was coming anyway, but Bc5 holds out longer.'] });
  });

  it('only names a piece that was really taken', () => {
    expect(materialName(5, ['r', 'p'], ['p'])).toBe('a rook');
    expect(materialName(6, ['q'], ['b'])).toBe('a queen for a bishop');
    expect(materialName(4, ['P', 'N', 'q'], ['q'])).toBe('a knight and a pawn');
    expect(materialName(2, ['p', 'b', 'p'], ['n'])).toBe('two pawns');
    expect(materialName(9, ['r', 'n', 'p'])).toBe('a lot of material');
    // A recapture still to come makes the pieces add up to something else.
    expect(materialName(2, ['r'])).toBe('material');
  });

  it('describes a check as a check, not as protection', () => {
    expect(describeIdea('4k3/1R6/6p1/4Np1p/7P/2r3PK/5b2/8 w - - 11 47', 'b7b8', { you: 'w' })?.text).toMatch(/check/);
  });

  it('explains good moves by what they do', () => {
    const move = review('r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1', 'Nc7+', [cp(500), ['d5c7']], [cp(-500), ['e8d8', 'c7a8']]);
    expect(explainMove(move, 'w')).toMatchObject({ headline: 'A fork', body: ['Nc7+ forks their king and rook.'], tag: null });
  });
});
