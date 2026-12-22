import { describe, expect, it } from 'vitest';
import { captureGain, hangingPieces, isTrapped, parseBoard, squareIndex, squareName } from './board';
import { findMotifs, materialSwing, readLine } from './tactics';

const kinds = (fen: string, uci: string) => findMotifs(fen, uci).map((motif) => motif.kind);

describe('captureGain', () => {
  it('counts a full exchange, cheapest piece first', () => {
    // Knight on e5 defended by a pawn, attacked by a rook: not worth taking.
    const defended = parseBoard('4k3/8/3p4/4n3/8/8/8/4RK2 w - - 0 1');
    expect(captureGain(defended, squareIndex('e5'), 'w')).toBe(0);
    // Attacked by a pawn as well: takes the knight, loses a pawn.
    const attacked = parseBoard('4k3/8/3p4/4n3/3P4/8/8/4RK2 w - - 0 1');
    expect(captureGain(attacked, squareIndex('e5'), 'w')).toBe(3);
  });

  it('sees through batteries and ignores pinned defenders', () => {
    // The knight on d7 is pinned to the king, so it doesn't defend e5.
    const pinned = parseBoard('3rk3/3n4/8/1B2p3/8/5N2/8/4K3 w - - 0 1');
    expect(captureGain(pinned, squareIndex('e5'), 'w')).toBe(1);
  });

  it('lists hanging pieces and trapped pieces', () => {
    const board = parseBoard('4k3/8/8/8/8/1P6/b1P5/1K6 w - - 0 1');
    expect(hangingPieces(board, 'b').map(({ square }) => squareName(square))).toEqual(['a2']);
    expect(isTrapped(board, squareIndex('a2'))).toBe(true);
  });
});

describe('findMotifs', () => {
  it('finds a royal fork', () => {
    expect(kinds('r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1', 'd5c7')).toContain('fork');
  });

  it('does not call it a fork when the forking piece can be taken', () => {
    expect(kinds('r3k3/3b4/8/1b1N4/8/8/8/4K3 w - - 0 1', 'd5c7')).toContain('fork');
    expect(kinds('r3k3/8/1b6/3N4/8/8/8/4K3 w - - 0 1', 'd5c7')).not.toContain('fork');
  });

  it('finds pins, skewers and discovered checks', () => {
    expect(kinds('4k3/8/2n5/8/8/8/8/4KB2 w - - 0 1', 'f1b5')).toContain('pin');
    expect(kinds('3qk3/8/8/8/3k4/8/8/K6R w - - 0 1', 'h1h4')).not.toContain('pin');
    expect(kinds('8/8/8/q2k4/8/8/8/K6R w - - 0 1', 'h1h5')).toContain('skewer');
    expect(kinds('4k3/8/8/8/4N3/8/8/K3R3 w - - 0 1', 'e4c5')).toContain('discovered');
  });

  it('recognises back-rank mate', () => {
    expect(findMotifs('6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1', 'a1a8')).toEqual([{ kind: 'mate', backRank: true }]);
  });
});

describe('materialSwing', () => {
  it('allows for a recapture still to come when the line stops', () => {
    // Queen takes a defended pawn as the last move of the line.
    const line = readLine('4k3/2p5/3p4/8/8/8/3Q4/4K3 w - - 0 1', ['d2d6']);
    expect(materialSwing(line, 'w')).toBe(-8);
  });
});
