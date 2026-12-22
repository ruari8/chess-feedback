import { Chess } from 'chess.js';
import {
  applyUci,
  attackersOf,
  attacksFrom,
  captureGain,
  colorOf,
  hangingPieces,
  isTrapped,
  kingSquare,
  linedUpPieces,
  opposite,
  parseBoard,
  pieceValue,
  squareIndex,
  type Board,
  type Color,
} from './board';

export type LineStep = {
  san: string;
  uci: string;
  color: Color;
  /** Position after the move. */
  fen: string;
  piece: string;
  captured?: string;
  promotion?: string;
};

/** Plays UCI moves from a position, stopping at the first illegal one. */
export function readLine(fen: string, pv: string[], limit = pv.length): LineStep[] {
  const game = new Chess(fen);
  const steps: LineStep[] = [];
  for (const uci of pv.slice(0, limit)) {
    try {
      const color = game.turn();
      const move = game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
      steps.push({
        san: move.san,
        uci,
        color,
        fen: game.fen(),
        piece: move.piece,
        captured: move.captured,
        promotion: move.promotion,
      });
    } catch {
      break;
    }
  }
  return steps;
}

/** How far to count material along a variation, and how much further to check that it isn't handed back. */
const horizon = 7;
const confirmation = 12;

/** The part of a variation to count material over. Runs on through captures and promotions, so no exchange is cut in half. */
export function materialLine(fen: string, pv: string[], length = horizon): LineStep[] {
  const steps = readLine(fen, pv);
  let end = Math.min(steps.length, length);
  while (steps[end]?.captured || steps[end]?.promotion) end += 1;
  return steps.slice(0, end);
}

/** Material `color` wins in a variation and still has some moves later. Negative when it loses some for good, and 0 when it comes back. */
export function lastingGain(fen: string, pv: string[], color: Color): number {
  const gain = materialSwing(materialLine(fen, pv), color);
  const later = materialSwing(materialLine(fen, pv, confirmation), color);
  return Math.sign(gain) === Math.sign(later) ? gain : 0;
}

/** Material `color` comes out ahead by over a line, allowing for a recapture still pending at the end. */
export function materialSwing(steps: LineStep[], color: Color): number {
  let balance = 0;
  for (const step of steps) {
    const gained = pieceValue(step.captured) + (step.promotion ? pieceValue(step.promotion) - 1 : 0);
    balance += step.color === color ? gained : -gained;
  }
  const last = steps.at(-1);
  if (last?.captured) {
    const pending = captureGain(parseBoard(last.fen), squareIndex(last.uci.slice(2, 4)), opposite(last.color));
    balance += last.color === color ? -pending : pending;
  }
  return balance;
}

export type Motif =
  | { kind: 'mate'; backRank: boolean }
  | { kind: 'promotion' }
  /** `gain` is the net material after best recaptures. `free` when nothing defended it. */
  | { kind: 'winsPiece'; square: number; piece: string; gain: number; free: boolean }
  | { kind: 'fork'; targets: number[] }
  | { kind: 'doubleCheck' }
  | { kind: 'discovered'; by: number; target: number; check: boolean }
  | { kind: 'skewer'; front: number; behind: number }
  | { kind: 'pin'; front: number; behind: number }
  | { kind: 'removesDefender'; target: number }
  | { kind: 'traps'; target: number };

/** What a move does tactically, strongest idea first. Judged from the board alone, so use it to explain engine moves, not to pick moves. */
export function findMotifs(fen: string, uci: string): Motif[] {
  const before = parseBoard(fen);
  const from = squareIndex(uci.slice(0, 2));
  const to = squareIndex(uci.slice(2, 4));
  const mover = before[from];
  if (!mover) return [];

  const color = colorOf(mover);
  const enemy = opposite(color);
  const after = applyUci(before, uci);
  const placed = after[to]!;
  const motifs: Motif[] = [];
  const enemyKing = kingSquare(after, enemy);
  const isCheck = attackersOf(after, enemyKing, color).length > 0;

  if (isCheck && isMate(fen, uci)) return [{ kind: 'mate', backRank: isBackRankMate(after, enemyKing, enemy, placed, color) }];
  if (uci[4]) motifs.push({ kind: 'promotion' });

  const loses = captureGain(after, to, enemy);
  const taken = pieceValue(before[to]);
  if (taken - loses > 0) {
    motifs.push({
      kind: 'winsPiece',
      square: to,
      piece: before[to]!,
      gain: taken - loses,
      free: attackersOf(before, to, enemy).length === 0,
    });
  }
  // The rest are threats, which only work if the piece making them can't simply be taken.
  const safe = loses === 0;

  const targets = attacksFrom(after, to).filter((square) => {
    const piece = after[square];
    if (!piece || colorOf(piece) !== enemy) return false;
    if (square === enemyKing) return true;
    return pieceValue(piece) >= 3 && captureGainWith(after, to, square) > 0;
  });
  if (safe && targets.length >= 2) {
    motifs.push({ kind: 'fork', targets: targets.sort((a, b) => pieceValue(after[b]) - pieceValue(after[a])) });
  }

  const revealed = revealedAttacks(before, after, from, to, color);
  const checkers = attackersOf(after, enemyKing, color);
  if (checkers.length >= 2) motifs.push({ kind: 'doubleCheck' });
  if (revealed.length > 0) motifs.push(revealed[0]);

  if (safe) {
    for (const { front, behind } of linedUpPieces(after, to)) {
      const [frontPiece, behindPiece] = [after[front]!, after[behind]!];
      if (colorOf(frontPiece) !== enemy || colorOf(behindPiece) !== enemy) continue;
      const wasLinedUp = linedUpPieces(before, from).some((pair) => pair.front === front && pair.behind === behind);
      if (wasLinedUp || pieceValue(frontPiece) < 3) continue;
      if (behind === enemyKing) motifs.push({ kind: 'pin', front, behind });
      else if (pieceValue(frontPiece) > pieceValue(behindPiece)) {
        const exposed = after.slice();
        exposed[front] = null;
        if (pieceValue(behindPiece) >= 3 && captureGain(exposed, behind, color) > 0) motifs.push({ kind: 'skewer', front, behind });
      } else if (pieceValue(behindPiece) > pieceValue(placed) && pieceValue(behindPiece) > pieceValue(frontPiece)) {
        motifs.push({ kind: 'pin', front, behind });
      }
    }
  }

  if (before[to]) {
    const defended = attacksFrom(before, to);
    const loose = hangingPieces(after, enemy).find(
      ({ square, piece }) =>
        square !== to &&
        pieceValue(piece) >= 3 &&
        defended.includes(square) &&
        // If it can take back, it isn't left hanging.
        !attacksFrom(after, square).includes(to) &&
        captureGain(before, square, color) === 0,
    );
    if (loose) motifs.push({ kind: 'removesDefender', target: loose.square });
  }

  if (safe && !isCheck) {
    const trapped = after.findIndex(
      (piece, square) =>
        piece !== null &&
        colorOf(piece) === enemy &&
        pieceValue(piece) >= 3 &&
        attacksFrom(after, to).includes(square) &&
        isTrapped(after, square) &&
        !isTrapped(before, square),
    );
    if (trapped >= 0) motifs.push({ kind: 'traps', target: trapped });
  }

  return motifs;
}

/** What capturing from one specific square nets, unlike `captureGain`, which starts with the cheapest attacker. */
function captureGainWith(board: Board, from: number, to: number): number {
  const next = board.slice();
  const victim = pieceValue(next[to]);
  const color = colorOf(next[from]!);
  next[to] = next[from];
  next[from] = null;
  const king = kingSquare(next, color);
  if (king >= 0 && attackersOf(next, king, opposite(color)).length > 0) return 0;
  return victim - captureGain(next, to, opposite(color));
}

function revealedAttacks(before: Board, after: Board, from: number, to: number, color: Color): Motif[] {
  const found: Array<Extract<Motif, { kind: 'discovered' }>> = [];
  after.forEach((piece, square) => {
    if (!piece || square === to || colorOf(piece) !== color || !'brq'.includes(piece.toLowerCase())) return;
    // Castling also moves the rook; that isn't a discovery.
    if (before[square] !== piece) return;
    const had = attacksFrom(before, square);
    if (!had.includes(from)) return;
    for (const target of attacksFrom(after, square)) {
      const victim = after[target];
      if (!victim || colorOf(victim) === color || had.includes(target)) continue;
      const check = victim.toLowerCase() === 'k';
      if (check || (pieceValue(victim) >= 3 && captureGainWith(after, square, target) > 0)) {
        found.push({ kind: 'discovered', by: square, target, check });
      }
    }
  });
  return found.sort((a, b) => pieceValue(after[b.target]) - pieceValue(after[a.target]));
}

function isMate(fen: string, uci: string): boolean {
  try {
    const game = new Chess(fen);
    game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    return game.isCheckmate();
  } catch {
    return false;
  }
}

/** Mate along the back rank by a rook or queen, with the king shut in by its own pieces. */
function isBackRankMate(board: Board, king: number, kingColor: Color, attacker: string, color: Color): boolean {
  const homeRow = kingColor === 'w' ? 7 : 0;
  if (king >> 3 !== homeRow || !'rq'.includes(attacker.toLowerCase())) return false;
  if (!attackersOf(board, king, color).some((square) => square >> 3 === homeRow)) return false;
  const nextRow = kingColor === 'w' ? 6 : 1;
  const inFront = [-1, 0, 1].map((dx) => (king & 7) + dx).filter((file) => file >= 0 && file < 8);
  const blocked = inFront.filter((file) => {
    const piece = board[nextRow * 8 + file];
    return piece !== null && colorOf(piece) === kingColor;
  });
  return blocked.length >= inFront.length - 1;
}

export function isBackRankMateLine(steps: LineStep[]): boolean {
  const last = steps.at(-1);
  if (!last?.san.endsWith('#')) return false;
  const board = parseBoard(last.fen);
  const loser = opposite(last.color);
  const mover = board[squareIndex(last.uci.slice(2, 4))];
  return mover !== null && isBackRankMate(board, kingSquare(board, loser), loser, mover, last.color);
}
