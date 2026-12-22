import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';
import { takenPieces } from './board';

function fensOf(moves: string, start?: string) {
  const chess = new Chess(start);
  return [chess.fen(), ...moves.split(' ').map((san) => (chess.move(san), chess.fen()))];
}

describe('takenPieces', () => {
  it('is empty before anything is taken, and for a game set up without some pieces', () => {
    expect(takenPieces(fensOf('e4 e5'))).toEqual({ w: '', b: '' });
    expect(takenPieces(['6k1/3Q4/8/8/8/8/8/6K1 b - - 0 1'])).toEqual({ w: '', b: '' });
  });

  it('gives each side what it took, pawns first', () => {
    expect(takenPieces(fensOf('e4 d5 exd5 Qxd5 Nc3 Qxg2 Bxg2 Bh3 Bxh3'))).toEqual({ w: 'pbq', b: 'pp' });
  });

  it('counts en passant once', () => {
    expect(takenPieces(fensOf('e4 a6 e5 d5 exd6'))).toEqual({ w: 'p', b: '' });
  });

  it("doesn't count a promoted pawn as taken, and still counts the new queen when it falls", () => {
    const start = '1n6/P3k3/8/8/8/8/8/R3K3 w - - 0 1';
    expect(takenPieces(fensOf('axb8=Q', start))).toEqual({ w: 'n', b: '' });
    expect(takenPieces(fensOf('a8=Q Kd7 Qxb8', start))).toEqual({ w: 'n', b: '' });
    expect(takenPieces(fensOf('a8=Q Nc6 Qxc6 Kf7 Qe8+ Kxe8', start))).toEqual({ w: 'n', b: 'q' });
  });
});
