import { Chess, type Move } from 'chess.js';
import type { EngineAnalysis, EngineScore } from './engine';

export type Color = 'w' | 'b';

export type MoveClassification =
  | 'book'
  | 'best'
  | 'great'
  | 'excellent'
  | 'good'
  | 'inaccuracy'
  | 'mistake'
  | 'blunder'
  | 'missed mate';

export type ReviewMove = {
  ply: number;
  moveNumber: number;
  color: Color;
  san: string;
  uci: string;
  from: string;
  to: string;
  before: string;
  after: string;
  bestMove: string;
  bestMoveSan: string;
  /** Engine's best line from the position before the move, in SAN. */
  bestLine: string[];
  /** The opponent's best reply after the move that was played, in SAN. */
  reply?: string;
  /** Evaluations in centipawns from White's point of view. */
  evalBefore: number | null;
  evalAfter: number | null;
  /** Winning chances (0-100) for the player who moved. */
  winBefore: number;
  winAfter: number;
  classification: MoveClassification;
  note: string;
  depth: number;
  clockAfter?: string;
};

export type ParsedGame = {
  headers: Record<string, string>;
  moves: Move[];
  startingFen: string;
  moveClocks: string[];
};

export type SideStats = {
  accuracy: number;
  counts: Record<MoveClassification, number>;
};

export type ReviewSummary = {
  white: SideStats;
  black: SideStats;
  result: string;
};

const pieceNames: Record<string, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

export function parsePgn(pgn: string): ParsedGame {
  const game = new Chess();
  game.loadPgn(pgn.trim(), { strict: false });
  const moves = game.history({ verbose: true });

  if (moves.length === 0) {
    throw new Error('No legal moves were found in that PGN.');
  }

  const headers = cleanHeaders(game.getHeaders());
  const setupFen = headers.SetUp === '1' && headers.FEN ? headers.FEN : undefined;

  return {
    headers,
    moves,
    startingFen: setupFen ?? new Chess().fen(),
    moveClocks: extractClockComments(pgn),
  };
}

/** Lichess' win-probability curve: centipawns (side to move) to 0-100. */
export function winChance(cp: number): number {
  const clamped = Math.max(-1000, Math.min(1000, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
}

/** Converts an engine score into centipawns from White's point of view. Mates map to ±100000 minus distance. */
export function scoreToWhiteCp(score: EngineScore | undefined, fen: string): number | null {
  if (!score) return null;
  const turn = sideToMove(fen);

  let fromSideToMove: number;
  if (score.type === 'mate') {
    // "mate 0" means the side to move is already mated.
    const sign = score.value > 0 ? 1 : -1;
    fromSideToMove = sign * (100000 - Math.min(Math.abs(score.value), 1000));
  } else {
    fromSideToMove = score.value;
  }

  return turn === 'w' ? fromSideToMove : -fromSideToMove;
}

export function winChanceFor(color: Color, whiteCp: number | null): number {
  if (whiteCp === null) return 50;
  return winChance(color === 'w' ? whiteCp : -whiteCp);
}

export function classifyMove(params: {
  ply: number;
  move: Move;
  before: EngineAnalysis;
  after: EngineAnalysis;
  clockAfter?: string;
  bookMove?: boolean;
}): ReviewMove {
  const { ply, move, before, after, clockAfter, bookMove = false } = params;
  const mover = move.color;
  const uci = moveToUci(move);
  const bestLine = before.lines[0];
  const bestMove = before.bestMove || bestLine?.pv[0] || '';
  const evalBefore = scoreToWhiteCp(bestLine?.score, before.fen);
  const evalAfter = afterEval(move, after);
  const winBefore = winChanceFor(mover, evalBefore);
  const winAfter = winChanceFor(mover, evalAfter);
  const loss = Math.max(0, winBefore - winAfter);
  const isBest = uci === bestMove;

  let classification: MoveClassification;
  if (bookMove) classification = 'book';
  else if (hadMate(mover, evalBefore) && !hadMate(mover, evalAfter) && winAfter < 90) classification = 'missed mate';
  else if (isBest || loss < 1) classification = isOnlyMove(before, mover) && isBest ? 'great' : 'best';
  else if (loss < 2) classification = 'excellent';
  else if (loss < 5) classification = 'good';
  else if (loss < 10) classification = 'inaccuracy';
  else if (loss < 20) classification = 'mistake';
  else classification = 'blunder';

  const bestMoveSan = uciToSan(move.before, bestMove);
  const replyUci = after.lines[0]?.pv[0] ?? after.bestMove;
  const reply = replyUci ? uciToSan(move.after, replyUci) : undefined;

  const review: ReviewMove = {
    ply,
    moveNumber: fullMoveNumber(move.before),
    color: mover,
    san: move.san,
    uci,
    from: move.from,
    to: move.to,
    before: move.before,
    after: move.after,
    bestMove,
    bestMoveSan,
    bestLine: pvToSan(move.before, bestLine?.pv ?? [], 8),
    reply,
    evalBefore,
    evalAfter,
    winBefore,
    winAfter,
    classification,
    note: '',
    depth: Math.max(before.depth, after.depth),
    clockAfter,
  };

  review.note = explainMove(review, after);
  return review;
}

function afterEval(move: Move, after: EngineAnalysis): number | null {
  const game = new Chess(move.after);
  if (game.isCheckmate()) return move.color === 'w' ? 100000 : -100000;
  if (game.isDraw() || game.isStalemate()) return 0;
  return scoreToWhiteCp(after.lines[0]?.score, after.fen);
}

function hadMate(color: Color, whiteCp: number | null): boolean {
  if (whiteCp === null || Math.abs(whiteCp) < 90000) return false;
  return color === 'w' ? whiteCp > 0 : whiteCp < 0;
}

/** True when the best move is the only one that keeps the position. */
function isOnlyMove(before: EngineAnalysis, mover: Color): boolean {
  const [first, second] = before.lines;
  if (!first || !second) return false;
  const best = winChanceFor(mover, scoreToWhiteCp(first.score, before.fen));
  const next = winChanceFor(mover, scoreToWhiteCp(second.score, before.fen));
  return best - next >= 20 && best < 97;
}

export function explainMove(move: ReviewMove, after?: EngineAnalysis): string {
  const you = move.color === 'w' ? 'White' : 'Black';
  const swing = `Winning chances went from ${Math.round(move.winBefore)}% to ${Math.round(move.winAfter)}%.`;
  const better = move.bestMoveSan && move.bestMoveSan !== move.san ? betterMoveText(move) : '';
  const threat = threatText(move, after);

  switch (move.classification) {
    case 'book':
      return `${move.san} is opening theory.`;
    case 'great':
      return `${move.san} was the only good move here. Everything else lost ground.`;
    case 'best':
      return `${move.san} was the engine's top choice.`;
    case 'excellent':
      return `${move.san} is nearly as good as the top move${better ? ` (${move.bestMoveSan})` : ''}.`;
    case 'good':
      return `${move.san} is fine, but ${move.bestMoveSan} was a little more precise.`;
    case 'missed mate':
      return `${you} had a forced mate starting with ${move.bestMoveSan}. ${move.san} let it slip.`;
    default:
      return [threat, swing, better].filter(Boolean).join(' ');
  }
}

function betterMoveText(move: ReviewMove): string {
  const captured = capturedBy(move.before, move.bestMove);
  const capture = captured ? `, winning the ${captured}` : '';
  return `Better was ${move.bestMoveSan}${capture}.`;
}

function threatText(move: ReviewMove, after?: EngineAnalysis): string {
  if (!move.reply) return '';
  const score = after?.lines[0]?.score;
  if (score?.type === 'mate' && score.value > 0) {
    return `${move.san} allows mate in ${score.value}, starting with ${move.reply}.`;
  }

  const replyUci = after?.lines[0]?.pv[0];
  const captured = replyUci ? capturedBy(move.after, replyUci) : null;
  if (captured && captured !== 'pawn') {
    return `${move.san} allows ${move.reply}, which takes the ${captured}.`;
  }

  if (move.classification === 'inaccuracy') return '';
  return `After ${move.san}, ${move.reply} is the strong reply.`;
}

function capturedBy(fen: string, uci: string): string | null {
  if (!uci || uci.length < 4) return null;
  try {
    const game = new Chess(fen);
    const move = game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    return move.captured ? pieceNames[move.captured] : null;
  } catch {
    return null;
  }
}

export function summarizeReview(parsed: ParsedGame, moves: ReviewMove[]): ReviewSummary {
  return {
    white: sideStats(moves.filter((move) => move.color === 'w')),
    black: sideStats(moves.filter((move) => move.color === 'b')),
    result: parsed.headers.Result ?? '*',
  };
}

function sideStats(moves: ReviewMove[]): SideStats {
  const counts = emptyCounts();
  moves.forEach((move) => {
    counts[move.classification] += 1;
  });

  return {
    accuracy: moves.length
      ? Number((moves.reduce((sum, move) => sum + moveAccuracy(move), 0) / moves.length).toFixed(1))
      : 0,
    counts,
  };
}

/** Lichess' per-move accuracy from the drop in winning chances. */
export function moveAccuracy(move: Pick<ReviewMove, 'winBefore' | 'winAfter'>): number {
  const loss = Math.max(0, move.winBefore - move.winAfter);
  return Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669));
}

export function emptyCounts(): Record<MoveClassification, number> {
  return {
    book: 0,
    best: 0,
    great: 0,
    excellent: 0,
    good: 0,
    inaccuracy: 0,
    mistake: 0,
    blunder: 0,
    'missed mate': 0,
  };
}

export function isMistake(move: ReviewMove): boolean {
  return (
    move.classification === 'mistake' ||
    move.classification === 'blunder' ||
    move.classification === 'missed mate'
  );
}

export function scoreLabel(cp: number | null): string {
  if (cp === null) return '–';
  if (Math.abs(cp) >= 90000) {
    const distance = 100000 - Math.abs(cp);
    if (distance === 0) return '#';
    return `${cp > 0 ? '' : '-'}M${distance}`;
  }
  const pawns = cp / 100;
  return `${pawns > 0 ? '+' : ''}${pawns.toFixed(1)}`;
}

export function moveToUci(move: Pick<Move, 'from' | 'to' | 'promotion'>): string {
  return `${move.from}${move.to}${move.promotion ?? ''}`;
}

export function uciToSan(fen: string, uci: string): string {
  if (!uci || uci === '(none)') return '';

  try {
    const game = new Chess(fen);
    return game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san;
  } catch {
    return uci;
  }
}

/** Converts a UCI principal variation into SAN, stopping at the first illegal move. */
export function pvToSan(fen: string, pv: string[], limit = pv.length): string[] {
  const game = new Chess(fen);
  const sans: string[] = [];

  for (const uci of pv.slice(0, limit)) {
    try {
      sans.push(game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san);
    } catch {
      break;
    }
  }

  return sans;
}

/** "12." for White's move 12, "12..." for Black's. */
export function moveLabel(fen: string, san: string): string {
  const number = fullMoveNumber(fen);
  return `${number}${sideToMove(fen) === 'w' ? '.' : '...'}${san}`;
}

/** Formats a SAN line with move numbers, e.g. "12...Nf6 13.Bg5 h6". */
export function formatLine(fen: string, sans: string[]): string {
  let number = fullMoveNumber(fen);
  let turn = sideToMove(fen);

  return sans
    .map((san, index) => {
      const prefix = turn === 'w' ? `${number}.` : index === 0 ? `${number}...` : '';
      if (turn === 'b') number += 1;
      turn = turn === 'w' ? 'b' : 'w';
      return `${prefix}${san}`;
    })
    .join(' ');
}

export function sideToMove(fen: string): Color {
  return fen.split(' ')[1] === 'b' ? 'b' : 'w';
}

export function fullMoveNumber(fen: string): number {
  return Number(fen.split(' ')[5] || '1');
}

function cleanHeaders(headers: Record<string, string | null>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).filter((entry): entry is [string, string] => {
      const value = entry[1];
      return typeof value === 'string' && value.length > 0 && value !== '?';
    }),
  );
}

function extractClockComments(pgn: string): string[] {
  return Array.from(pgn.matchAll(/\{\s*\[%clk\s+([^\]\s]+)\]\s*\}/g)).map((match) => match[1]);
}

export function openingNameFromHeaders(headers: Record<string, string>): string | undefined {
  if (headers.Opening) return headers.Opening;
  const ecoUrl = headers.ECOUrl;
  if (!ecoUrl) return undefined;

  try {
    const slug = decodeURIComponent(ecoUrl.split('/').filter(Boolean).at(-1) ?? '');
    return slug.replace(/-/g, ' ').replace(/\s+/g, ' ').trim() || undefined;
  } catch {
    return undefined;
  }
}
