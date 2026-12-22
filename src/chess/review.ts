import { Chess, type Move } from 'chess.js';
import { applyUci, captureGain, opposite, parseBoard, pieceValue, squareIndex, type Color } from './board';
import type { EngineAnalysis, EngineScore } from './engine';
import { lastingGain, materialSwing, readLine } from './tactics';

export type { Color };

export type MoveClassification =
  | 'book'
  | 'forced'
  | 'brilliant'
  | 'great'
  | 'best'
  | 'excellent'
  | 'good'
  | 'inaccuracy'
  | 'mistake'
  | 'miss'
  | 'blunder';

export type ReviewMove = {
  ply: number;
  color: Color;
  san: string;
  uci: string;
  before: string;
  after: string;
  bestUci: string;
  bestSan: string;
  /** Engine's best line from the position before the move, in UCI. */
  bestPv: string[];
  /** The opponent's best line after the move that was played, in UCI. */
  replyPv: string[];
  /** Evaluations in centipawns from White's point of view. Mates are ±100000 minus distance. */
  evalBefore: number | null;
  evalAfter: number | null;
  /** Winning chances (0-100) for the player who moved. */
  winBefore: number;
  winAfter: number;
  classification: MoveClassification;
  /** Seconds left on the mover's clock after the move. */
  clock?: number;
  /** Seconds spent on the move. */
  spent?: number;
  /** This move ended the game by repeating the position a third time. */
  repetition?: boolean;
};

export type ParsedGame = {
  headers: Record<string, string>;
  moves: Move[];
  startingFen: string;
  /** Seconds left after each move, when the PGN has clocks. */
  clocks: Array<number | undefined>;
  /** The final position had come up twice before. */
  repetition: boolean;
};

export type SideStats = {
  accuracy: number;
  counts: Record<MoveClassification, number>;
};

export const classifications: MoveClassification[] = [
  'brilliant',
  'great',
  'best',
  'excellent',
  'good',
  'book',
  'forced',
  'inaccuracy',
  'miss',
  'mistake',
  'blunder',
];

export function parsePgn(pgn: string): ParsedGame {
  const game = new Chess();
  try {
    game.loadPgn(pgn.trim(), { strict: false });
  } catch {
    throw new Error("That doesn't look like a chess game. Paste the full PGN, including the moves.");
  }
  const moves = game.history({ verbose: true });
  if (moves.length === 0) throw new Error('That PGN has no moves in it.');

  const headers = cleanHeaders(game.getHeaders());
  // By position, because some moves can be missing their clock.
  const comments = new Map(game.getComments().map(({ fen, comment }) => [fen, comment]));
  const clocks = moves.map((move) => {
    const clock = comments.get(move.after)?.match(/\[%clk\s+([^\]\s]+)\]/)?.[1];
    return clock === undefined ? undefined : clockSeconds(clock);
  });

  return {
    headers,
    moves,
    startingFen: moves[0].before,
    clocks: clocks.some((clock) => clock !== undefined) ? clocks : [],
    repetition: game.isThreefoldRepetition(),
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
  let fromSideToMove: number;
  if (score.type === 'mate') {
    // "mate 0" means the side to move is already mated.
    const sign = score.value > 0 ? 1 : -1;
    fromSideToMove = sign * (100000 - Math.min(Math.abs(score.value), 1000));
  } else {
    fromSideToMove = score.value;
  }
  return sideToMove(fen) === 'w' ? fromSideToMove : -fromSideToMove;
}

export function winChanceFor(color: Color, whiteCp: number | null): number {
  if (whiteCp === null) return 50;
  return winChance(color === 'w' ? whiteCp : -whiteCp);
}

/** Moves until `color` delivers mate, or null when there is no forced mate. */
export function mateIn(color: Color, whiteCp: number | null): number | null {
  if (whiteCp === null || Math.abs(whiteCp) < 90000) return null;
  return whiteCp > 0 === (color === 'w') ? 100000 - Math.abs(whiteCp) : null;
}

/** Evaluation of a position from White's side, using the rules when the game is over there. */
export function evaluatePosition(fen: string, analysis: EngineAnalysis | null): number | null {
  const game = new Chess(fen);
  if (game.isCheckmate()) return game.turn() === 'w' ? -100000 : 100000;
  if (game.isDraw()) return 0;
  return scoreToWhiteCp(analysis?.lines[0]?.score, fen);
}

/** Moves kept of each engine line: enough to see an exchange through. */
const savedLine = 16;

export function reviewMove(params: {
  ply: number;
  move: Pick<Move, 'from' | 'to' | 'promotion' | 'color' | 'san' | 'before' | 'after'>;
  before: EngineAnalysis;
  after: EngineAnalysis;
  bookMove?: boolean;
  clock?: number;
  spent?: number;
  /** The move ended the game by repetition, which the engine can't know from the position alone. */
  repetition?: boolean;
}): ReviewMove {
  const { ply, move, before, after, bookMove = false, clock, spent, repetition = false } = params;
  const mover = move.color;
  const uci = moveToUci(move);
  const { bestLine, evalBefore } = repetition ? bestAtRepetition(move, before) : { bestLine: before.lines[0], evalBefore: evaluatePosition(move.before, before) };
  const bestUci = bestLine?.pv[0] || before.bestMove;
  const evalAfter = repetition ? 0 : evaluatePosition(move.after, after);
  const winBefore = winChanceFor(mover, evalBefore);
  const winAfter = winChanceFor(mover, evalAfter);

  const base = {
    ply,
    color: mover,
    san: move.san,
    uci,
    before: move.before,
    after: move.after,
    bestUci,
    bestSan: uciToSan(move.before, bestUci),
    bestPv: (bestLine?.pv ?? []).slice(0, savedLine),
    replyPv: repetition ? [] : (after.lines[0]?.pv ?? []).slice(0, savedLine),
    evalBefore,
    evalAfter,
    winBefore,
    winAfter,
    clock,
    spent,
    ...(repetition ? { repetition } : {}),
  };
  const second = before.lines.find((line) => line !== bestLine && line.pv[0] !== bestUci);
  const winSecond = second ? winChanceFor(mover, scoreToWhiteCp(second.score, before.fen)) : null;
  return { ...base, classification: classify(base, winSecond, before.lines.length, bookMove) };
}

/** The engine scores the repeating move as if the game went on, so weigh the draw it really is against the best other move. */
function bestAtRepetition(move: Pick<Move, 'from' | 'to' | 'promotion' | 'color' | 'before'>, before: EngineAnalysis) {
  const uci = moveToUci(move);
  const other = before.lines.find((line) => line.pv[0] !== uci);
  const score = scoreToWhiteCp(other?.score, move.before);
  if (score !== null && (move.color === 'w' ? score : -score) > 0) return { bestLine: other, evalBefore: score };
  return { bestLine: { pv: [uci] }, evalBefore: 0 };
}

/** Lichess' scale for walking into a forced mate, which matters less the more lost you already were. */
function allowedMate(move: Omit<ReviewMove, 'classification'>): MoveClassification | null {
  const enemy = opposite(move.color);
  const [coming, now] = [mateIn(enemy, move.evalBefore), mateIn(enemy, move.evalAfter)];
  if (move.evalBefore === null || now === null) return null;
  // Mate was on its way, but not this soon. The engine's own count wobbles by a move or two in long mates.
  if (coming !== null) return now * 2 <= coming ? 'inaccuracy' : null;
  const before = move.color === 'w' ? move.evalBefore : -move.evalBefore;
  return before < -999 ? 'inaccuracy' : before < -700 ? 'mistake' : 'blunder';
}

function classify(
  move: Omit<ReviewMove, 'classification'>,
  winSecond: number | null,
  lineCount: number,
  bookMove: boolean,
): MoveClassification {
  const loss = Math.max(0, move.winBefore - move.winAfter);
  const isBest = move.uci === move.bestUci;
  // Winning chances barely move when you were already losing, but mate is still mate.
  const mated = isBest ? null : allowedMate(move);
  if (mated) return mated;
  // The openings list has names for bad lines too, Fool's Mate included.
  if (bookMove && loss < 10) return 'book';
  if (isBest && lineCount === 1 && new Chess(move.before).moves().length === 1) return 'forced';

  const lostMate = mateIn(move.color, move.evalBefore) !== null && mateIn(move.color, move.evalAfter) === null;
  if (lostMate && !isBest && move.winAfter < 90 && move.winAfter >= 48) return 'miss';

  // Far ahead or far behind, winning chances hardly move whatever you play, so go by the evaluation itself.
  const slip = isBest ? 0 : evaluationLoss(move);
  if (loss < 5 && slip >= 300 && move.winAfter < 50) return 'inaccuracy';
  if (loss < 2 && slip >= 200) return 'good';

  if (isBest || loss < 1) {
    if (isSacrifice(move) && move.winAfter >= 50 && (winSecond ?? 0) < 90) return 'brilliant';
    const onlyMove = winSecond !== null && move.winBefore - winSecond >= 20 && move.winBefore < 97;
    return onlyMove && isBest && !isObviousRecapture(move) ? 'great' : 'best';
  }
  if (loss < 2) return 'excellent';
  if (loss < 5) return 'good';
  if (loss < 10) return 'inaccuracy';
  // A chance that went begging, rather than damage: still at least level afterwards.
  if (move.winAfter >= 48 && move.winBefore >= 65 && !losesMaterial(move)) return 'miss';
  return loss < 20 ? 'mistake' : 'blunder';
}

/** Centipawns given up, from the mover's side. */
function evaluationLoss(move: Omit<ReviewMove, 'classification'>): number {
  if (move.evalBefore === null || move.evalAfter === null) return 0;
  return (move.evalBefore - move.evalAfter) * (move.color === 'w' ? 1 : -1);
}

function losesMaterial(move: Omit<ReviewMove, 'classification'>): boolean {
  return lastingGain(move.before, [move.uci, ...move.replyPv], opposite(move.color)) >= 0.9;
}

/** The moved piece can be taken for a real loss of material, it isn't won straight back, and that's fine. */
function isSacrifice(move: Pick<ReviewMove, 'before' | 'uci' | 'color' | 'replyPv' | 'after'>): boolean {
  const before = parseBoard(move.before);
  const from = squareIndex(move.uci.slice(0, 2));
  const to = squareIndex(move.uci.slice(2, 4));
  if (pieceValue(before[from]) < 3 || pieceValue(before[from]) > 9 || move.uci[4]) return false;
  const enemy = opposite(move.color);
  const taken = pieceValue(before[to]);
  const offered = captureGain(applyUci(before, move.uci), to, enemy) - taken;
  const reply = readLine(move.after, move.replyPv, 4);
  const mates = readLine(move.after, move.replyPv).at(-1)?.san.endsWith('#') ?? false;
  if (!mates && materialSwing(reply, enemy) - taken < 1) return false;
  // A piece that was already lost where it stood isn't being sacrificed.
  return offered >= 2 && captureGain(before, from, enemy) < offered;
}

/** Taking something for free is good, but not worth a "great". */
function isObviousRecapture(move: Pick<ReviewMove, 'before' | 'uci' | 'color'>): boolean {
  const board = parseBoard(move.before);
  const to = squareIndex(move.uci.slice(2, 4));
  return board[to] !== null && captureGain(board, to, move.color) >= 1;
}

export function sideStats(moves: ReviewMove[], color: Color): SideStats {
  const counts = Object.fromEntries(classifications.map((name) => [name, 0])) as SideStats['counts'];
  for (const move of moves) if (move.color === color) counts[move.classification] += 1;
  return { accuracy: gameAccuracy(moves, color), counts };
}

/** Lichess' per-move accuracy from the drop in winning chances. */
export function moveAccuracy(move: Pick<ReviewMove, 'winBefore' | 'winAfter'>): number {
  const loss = Math.max(0, move.winBefore - move.winAfter);
  return Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669));
}

/**
 * Lichess' game accuracy: moves in sharp phases count for more, and the
 * harmonic mean stops one long quiet stretch from hiding a few disasters.
 */
export function gameAccuracy(moves: ReviewMove[], color: Color): number {
  if (!moves.some((move) => move.color === color)) return 0;
  const whiteWins = [winChanceFor('w', moves[0].evalBefore), ...moves.map((move) => winChanceFor('w', move.evalAfter))];
  const windowSize = Math.max(2, Math.min(8, Math.round(moves.length / 10)));

  let weighted = 0;
  let weights = 0;
  let inverse = 0;
  let count = 0;
  moves.forEach((move, index) => {
    if (move.color !== color) return;
    const accuracy = moveAccuracy(move);
    const start = Math.max(0, Math.min(index + 1 - windowSize + 1, whiteWins.length - windowSize));
    const weight = Math.max(0.5, Math.min(12, deviation(whiteWins.slice(start, start + windowSize))));
    weighted += accuracy * weight;
    weights += weight;
    inverse += 1 / Math.max(accuracy, 1);
    count += 1;
  });
  return Number(((weighted / weights + count / inverse) / 2).toFixed(1));
}

function deviation(values: number[]): number {
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length);
}

export function isError(move: Pick<ReviewMove, 'classification'>): boolean {
  return move.classification === 'mistake' || move.classification === 'blunder' || move.classification === 'miss';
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
  return uci ? (readLine(fen, [uci])[0]?.san ?? '') : '';
}

/** Converts a UCI principal variation into SAN, stopping at the first illegal move. */
export function pvToSan(fen: string, pv: string[], limit = pv.length): string[] {
  return readLine(fen, pv, limit).map((step) => step.san);
}

/** "12.Nf3" for White's move 12, "12...Nf6" for Black's. */
export function moveLabel(fen: string, san: string): string {
  return `${fullMoveNumber(fen)}${sideToMove(fen) === 'w' ? '.' : '...'}${san}`;
}

/** Move-numbered labels for a SAN line, e.g. ["12...Nf6", "13.Bg5", "h6"]. */
export function lineLabels(fen: string, sans: string[]): string[] {
  let number = fullMoveNumber(fen);
  let turn = sideToMove(fen);
  return sans.map((san, index) => {
    const prefix = turn === 'w' ? `${number}.` : index === 0 ? `${number}...` : '';
    if (turn === 'b') number += 1;
    turn = turn === 'w' ? 'b' : 'w';
    return `${prefix}${san}`;
  });
}

export function sideToMove(fen: string): Color {
  return fen.split(' ')[1] === 'b' ? 'b' : 'w';
}

export function fullMoveNumber(fen: string): number {
  return Number(fen.split(' ')[5] || '1');
}

export function clockSeconds(clock: string): number | undefined {
  const parts = clock.split(':').map(Number);
  if (parts.some((part) => !Number.isFinite(part))) return undefined;
  return parts.reduce((total, part) => total * 60 + part, 0);
}

/** "600+5" to { base: 600, increment: 5 }. Daily games ("1/86400") have no clock worth showing. */
export function parseTimeControl(value: string | undefined): { base: number; increment: number } | null {
  const match = value?.match(/^(\d+)(?:\+(\d+))?$/);
  return match ? { base: Number(match[1]), increment: Number(match[2] ?? 0) } : null;
}

/** Seconds spent on each move, from the clocks. */
export function timeSpent(clocks: ParsedGame['clocks'], timeControl: string | undefined): Array<number | undefined> {
  const control = parseTimeControl(timeControl);
  if (!control) return [];
  return clocks.map((clock, index) => {
    const previous = index < 2 ? control.base : clocks[index - 2];
    if (clock === undefined || previous === undefined) return undefined;
    return Math.max(0, Number((previous - clock + control.increment).toFixed(1)));
  });
}

function cleanHeaders(headers: Record<string, string | null>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).filter((entry): entry is [string, string] => {
      const value = entry[1];
      return typeof value === 'string' && value.length > 0 && value !== '?';
    }),
  );
}
