import { Chess } from 'chess.js';
import { applyUci, captureGain, colorOf, opposite, parseBoard, pieceValue, squareIndex, squareName, type Board, type Color } from './board';
import { materialSwing, readLine } from './tactics';

/** A piece left where it can be taken for a real loss. */
export type Sacrifice = {
  /** FEN letter of the piece on offer. */
  piece: string;
  square: string;
  /** Pawns' worth lost if it's taken, after counting what the move itself took. */
  cost: number;
};

/** Less than this is a trade, not a sacrifice. An exchange (rook for a minor piece) just makes it. */
const leastCost = 2;

/**
 * What a move gives up on purpose, or null. Judged from the board alone, so it says nothing about whether it works.
 * `replyPv` is the engine's answer, if there is one, and rules out offers it wins straight back.
 */
export function sacrificeOf(fen: string, uci: string, replyPv: string[] = []): Sacrifice | null {
  const before = parseBoard(fen);
  const [from, to] = [squareIndex(uci.slice(0, 2)), squareIndex(uci.slice(2, 4))];
  const mover = before[from];
  if (!mover || uci[4]) return null;
  const me = colorOf(mover);
  const enemy = opposite(me);
  const after = applyUci(before, uci);
  const taken = pieceValue(before[to]);
  // Throwing pieces at a bare king is only careless.
  if (!before.some((piece) => piece && colorOf(piece) === enemy && piece.toLowerCase() !== 'k')) return null;

  const offers = after
    .flatMap((piece, square): Sacrifice[] => {
      if (!piece || colorOf(piece) !== me || pieceValue(piece) < 3 || pieceValue(piece) > 9) return [];
      const cost = captureGain(after, square, enemy) - taken;
      return cost >= leastCost ? [{ piece, square: squareName(square), cost }] : [];
    })
    .sort((a, b) => b.cost - a.cost);
  if (offers.length === 0) return null;

  const game = new Chess(fen);
  const played = game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4) });
  const captures = game.moves({ verbose: true }).filter((move) => move.captured);
  return (
    offers.find((offer) => {
      const square = squareIndex(offer.square);
      // Being in check can mean there's no time to take it.
      const takers = captures.filter((move) => move.to === offer.square);
      if (takers.length === 0) return false;
      const origin = square === to ? from : square;
      const lostAnyway = captureGain(before, origin, enemy) >= leastCost && !canBeSaved(fen, before, origin, me);
      return !lostAnyway && !wonBack(played.after, offer, takers.map((move) => move.from + move.to + (move.promotion ?? '')), taken, replyPv, me);
    }) ?? null
  );
}

/** Some move takes the piece out of danger, so leaving it there was a choice. */
function canBeSaved(fen: string, board: Board, square: number, color: Color): boolean {
  const moves = new Chess(fen).moves({ verbose: true });
  return moves.some((move) => {
    const next = applyUci(board, move.from + move.to + (move.promotion ?? ''));
    const at = move.from === squareName(square) ? squareIndex(move.to) : square;
    return captureGain(next, at, opposite(color)) - pieceValue(board[squareIndex(move.to)]) < 1;
  });
}

/** Most of it comes straight back with the next move, which makes it a trade. */
function wonBack(fen: string, offer: Sacrifice, takers: string[], taken: number, replyPv: string[], me: Color): boolean {
  const accepted = replyPv.length > 1 && replyPv[0].slice(2, 4) === offer.square;
  if (accepted) {
    const line = readLine(fen, replyPv);
    if (line.at(-1)?.san.endsWith('#')) return false;
    return materialSwing(line.slice(0, 2), opposite(me)) - taken < leastCost;
  }
  const board = parseBoard(fen);
  return takers.every((uci) => {
    const next = applyUci(board, uci);
    const best = Math.max(0, ...next.map((piece, square) => (piece && colorOf(piece) !== me ? captureGain(next, square, me) : 0)));
    return offer.cost - best < leastCost;
  });
}

/** Legal moves that give something up, for the engine to check. */
export function sacrifices(fen: string): string[] {
  return new Chess(fen)
    .moves({ verbose: true })
    .map((move) => move.from + move.to + (move.promotion ?? ''))
    .filter((uci) => sacrificeOf(fen, uci) !== null);
}
