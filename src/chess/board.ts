/**
 * A small, fast board used for tactical questions chess.js can't answer:
 * who attacks what, and what a series of captures on one square is worth.
 * Squares are 0-63 with a8 = 0 and h1 = 63. Pieces are FEN letters.
 */
export type Color = 'w' | 'b';
export type Board = Array<string | null>;

const values: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
export const pieceNames: Record<string, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

const diagonals = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const straights = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const knightSteps = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const kingSteps = [...diagonals, ...straights];

export function parseBoard(fen: string): Board {
  const board: Board = [];
  for (const char of fen.slice(0, fen.indexOf(' '))) {
    if (char === '/') continue;
    const empty = Number(char);
    if (empty) for (let count = 0; count < empty; count += 1) board.push(null);
    else board.push(char);
  }
  return board;
}

export const squareIndex = (square: string) => (8 - Number(square[1])) * 8 + square.charCodeAt(0) - 97;
export const squareName = (index: number) => `${String.fromCharCode(97 + (index & 7))}${8 - (index >> 3)}`;
export const colorOf = (piece: string): Color => (piece < 'a' ? 'w' : 'b');
export const opposite = (color: Color): Color => (color === 'w' ? 'b' : 'w');
export const pieceValue = (piece: string | null | undefined) => (piece ? values[piece.toLowerCase()] : 0);
export const pieceName = (piece: string) => pieceNames[piece.toLowerCase()];
const isColor = (piece: string | null, color: Color): piece is string => piece !== null && colorOf(piece) === color;

function sliderSteps(type: string): number[][] {
  if (type === 'b') return diagonals;
  if (type === 'r') return straights;
  return type === 'q' ? kingSteps : [];
}

function walk(from: number, step: number[], visit: (square: number) => boolean): void {
  let x = (from & 7) + step[0];
  let y = (from >> 3) + step[1];
  while (x >= 0 && x < 8 && y >= 0 && y < 8) {
    if (!visit(y * 8 + x)) return;
    x += step[0];
    y += step[1];
  }
}

function jump(from: number, step: number[]): number {
  const x = (from & 7) + step[0];
  const y = (from >> 3) + step[1];
  return x >= 0 && x < 8 && y >= 0 && y < 8 ? y * 8 + x : -1;
}

/** Squares the piece on `from` attacks or defends. */
export function attacksFrom(board: Board, from: number): number[] {
  const piece = board[from];
  if (!piece) return [];
  const type = piece.toLowerCase();
  const found: number[] = [];

  if (type === 'p') {
    const forward = colorOf(piece) === 'w' ? -1 : 1;
    found.push(jump(from, [-1, forward]), jump(from, [1, forward]));
  } else if (type === 'n' || type === 'k') {
    for (const step of type === 'n' ? knightSteps : kingSteps) found.push(jump(from, step));
  } else {
    for (const step of sliderSteps(type)) {
      walk(from, step, (square) => {
        found.push(square);
        return board[square] === null;
      });
    }
  }
  return found.filter((square) => square >= 0);
}

/** Pieces of `color` that attack (or defend) `target`. */
export function attackersOf(board: Board, target: number, color: Color): number[] {
  const found: number[] = [];
  const own = (type: string) => (color === 'w' ? type.toUpperCase() : type);

  const back = color === 'w' ? 1 : -1;
  for (const dx of [-1, 1]) {
    const square = jump(target, [dx, back]);
    if (square >= 0 && board[square] === own('p')) found.push(square);
  }
  for (const step of knightSteps) {
    const square = jump(target, step);
    if (square >= 0 && board[square] === own('n')) found.push(square);
  }
  for (const step of kingSteps) {
    const square = jump(target, step);
    if (square >= 0 && board[square] === own('k')) found.push(square);
  }
  for (const [steps, type] of [[diagonals, 'b'], [straights, 'r']] as const) {
    for (const step of steps) {
      walk(target, step, (square) => {
        const piece = board[square];
        if (piece === null) return true;
        if (piece === own(type) || piece === own('q')) found.push(square);
        return false;
      });
    }
  }
  return found;
}

export function kingSquare(board: Board, color: Color): number {
  return board.indexOf(color === 'w' ? 'K' : 'k');
}

/** Moves a piece without checking legality. Handles promotion, castling and en passant. */
export function applyUci(board: Board, uci: string): Board {
  const next = board.slice();
  const from = squareIndex(uci.slice(0, 2));
  const to = squareIndex(uci.slice(2, 4));
  const piece = next[from];
  if (!piece) return next;
  const type = piece.toLowerCase();

  if (type === 'p' && (from & 7) !== (to & 7) && next[to] === null) next[(from & 56) | (to & 7)] = null;
  if (type === 'k' && Math.abs((from & 7) - (to & 7)) === 2) {
    const row = from & 56;
    const kingside = (to & 7) === 6;
    next[row | (kingside ? 5 : 3)] = next[row | (kingside ? 7 : 0)];
    next[row | (kingside ? 7 : 0)] = null;
  }
  next[to] = uci[4] ? (piece < 'a' ? uci[4].toUpperCase() : uci[4]) : piece;
  next[from] = null;
  return next;
}

/**
 * Material `color` wins by starting a capture sequence on `target`, with both
 * sides always recapturing with their cheapest piece and free to stop.
 * Pinned pieces don't take part. 0 means there is nothing to win.
 */
export function captureGain(board: Board, target: number, color: Color): number {
  return bestExchange(board.slice(), target, color);
}

function bestExchange(board: Board, target: number, color: Color): number {
  const victim = board[target];
  if (!victim) return 0;
  const attackers = attackersOf(board, target, color).sort((a, b) => pieceValue(board[a]) - pieceValue(board[b]));

  for (const from of attackers) {
    const piece = board[from]!;
    board[target] = piece;
    board[from] = null;
    const king = kingSquare(board, color);
    const legal = king < 0 || attackersOf(board, king, opposite(color)).length === 0;
    const gain = legal ? pieceValue(victim) - bestExchange(board, target, opposite(color)) : 0;
    board[from] = piece;
    board[target] = victim;
    if (legal) return Math.max(0, gain);
  }
  return 0;
}

export type Hanging = { square: number; piece: string; gain: number };

/** Pieces of `color` the other side could profitably capture, most valuable win first. */
export function hangingPieces(board: Board, color: Color): Hanging[] {
  const found: Hanging[] = [];
  board.forEach((piece, square) => {
    if (!isColor(piece, color) || piece.toLowerCase() === 'k') return;
    const gain = captureGain(board, square, opposite(color));
    if (gain > 0) found.push({ square, piece, gain });
  });
  return found.sort((a, b) => b.gain - a.gain);
}

/** The first two pieces met going outward from a slider, for spotting pins and skewers. */
export function linedUpPieces(board: Board, from: number): Array<{ front: number; behind: number }> {
  const piece = board[from];
  if (!piece) return [];
  const pairs: Array<{ front: number; behind: number }> = [];
  for (const step of sliderSteps(piece.toLowerCase())) {
    let front = -1;
    walk(from, step, (square) => {
      if (board[square] === null) return true;
      if (front < 0) {
        front = square;
        return true;
      }
      pairs.push({ front, behind: square });
      return false;
    });
  }
  return pairs;
}

/** True when every square the piece can go to (including staying) loses it. */
export function isTrapped(board: Board, square: number): boolean {
  const piece = board[square];
  if (!piece || 'pk'.includes(piece.toLowerCase())) return false;
  const color = colorOf(piece);
  if (captureGain(board, square, opposite(color)) === 0) return false;

  return attacksFrom(board, square)
    .filter((to) => !isColor(board[to], color) && !'kK'.includes(board[to] ?? ' '))
    .every((to) => {
      const next = board.slice();
      const taken = pieceValue(next[to]);
      next[to] = piece;
      next[square] = null;
      return captureGain(next, to, opposite(color)) > taken;
    });
}

/** Material balance from `color`'s side, kings excluded. */
export function materialFor(board: Board, color: Color): number {
  return board.reduce((sum, piece) => {
    if (!piece || piece.toLowerCase() === 'k') return sum;
    return sum + (colorOf(piece) === color ? 1 : -1) * pieceValue(piece);
  }, 0);
}

const takenOrder = 'pbnrq';

/**
 * What each side has captured by the last of these positions, one move apart, as piece
 * letters from pawns up. Following the moves keeps promotions right: comparing with a
 * full set would call a new queen the old one and count its pawn as taken.
 */
export function takenPieces(fens: string[]): Record<Color, string> {
  const taken: Record<Color, string[]> = { w: [], b: [] };
  let before = fens[0];
  for (const after of fens.slice(1)) {
    const mover: Color = before.split(' ')[1] === 'b' ? 'b' : 'w';
    const own = (piece: string | null) => isColor(piece, opposite(mover));
    const left = parseBoard(after).filter(own);
    for (const piece of parseBoard(before).filter(own)) {
      const found = left.indexOf(piece);
      if (found >= 0) left.splice(found, 1);
      else taken[mover].push(piece!.toLowerCase());
    }
    before = after;
  }
  const list = (color: Color) => taken[color].sort((a, b) => takenOrder.indexOf(a) - takenOrder.indexOf(b)).join('');
  return { w: list('w'), b: list('b') };
}

export function squareBetween(a: number, b: number, middle: number): boolean {
  const dx = Math.sign((b & 7) - (a & 7));
  const dy = Math.sign((b >> 3) - (a >> 3));
  let found = false;
  walk(a, [dx, dy], (square) => {
    if (square === b) return false;
    if (square === middle) found = true;
    return !found;
  });
  return found;
}
