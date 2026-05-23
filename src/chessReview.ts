import { Chess, type Move } from 'chess.js';

export type EngineScore =
  | { type: 'cp'; value: number }
  | { type: 'mate'; value: number };

export type EngineAnalysis = {
  fen: string;
  bestMove: string;
  ponder?: string;
  score: EngineScore | null;
  depth: number;
  pv: string[];
};

export type MoveClassification =
  | 'book'
  | 'brilliant'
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
  color: 'w' | 'b';
  san: string;
  lan: string;
  from: string;
  to: string;
  before: string;
  after: string;
  bestMove: string;
  bestMoveSan: string;
  evalBefore: number | null;
  evalAfter: number | null;
  loss: number;
  classification: MoveClassification;
  note: string;
  depth: number;
  pv: string[];
  clockAfter?: string;
};

export type ParsedGame = {
  headers: Record<string, string>;
  moves: Move[];
  startingFen: string;
  moveClocks: string[];
};

export type ReviewSummary = {
  moves: ReviewMove[];
  whiteAccuracy: number;
  blackAccuracy: number;
  counts: Record<MoveClassification, number>;
  result: string;
  white: string;
  black: string;
  whiteElo?: string;
  blackElo?: string;
  opening?: string;
  eco?: string;
  timeControl?: string;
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

export function classifyMove(params: {
  ply: number;
  move: Move;
  before: EngineAnalysis;
  after: EngineAnalysis;
  clockAfter?: string;
  bookMove?: boolean;
}): ReviewMove {
  const { ply, move, before, after, clockAfter, bookMove = false } = params;
  const evalBefore = scoreToWhiteCp(before.score, sideToMove(before.fen));
  const evalAfter = scoreToWhiteCp(after.score, sideToMove(after.fen));
  const loss = calculateLoss(move.color, evalBefore, evalAfter);
  const bestMoveSan = uciToSan(move.before, before.bestMove);
  const actualUci = moveToUci(move);
  const classification = chooseClassification({
    actualUci,
    bestMove: before.bestMove,
    loss,
    move,
    evalBefore,
    evalAfter,
    bookMove,
  });

  return {
    ply,
    moveNumber: fullMoveNumber(move),
    color: move.color,
    san: move.san,
    lan: move.lan,
    from: move.from,
    to: move.to,
    before: move.before,
    after: move.after,
    bestMove: before.bestMove,
    bestMoveSan,
    evalBefore,
    evalAfter,
    loss,
    classification,
    note: feedbackFor(classification, move, bestMoveSan, loss),
    depth: Math.max(before.depth, after.depth),
    pv: before.pv,
    clockAfter,
  };
}

export function summarizeReview(
  parsed: ParsedGame,
  moves: ReviewMove[],
): ReviewSummary {
  const counts = makeEmptyCounts();
  moves.forEach((move) => {
    counts[move.classification] += 1;
  });

  const whiteMoves = moves.filter((move) => move.color === 'w');
  const blackMoves = moves.filter((move) => move.color === 'b');

  return {
    moves,
    whiteAccuracy: calculateAccuracy(whiteMoves),
    blackAccuracy: calculateAccuracy(blackMoves),
    counts,
    result: parsed.headers.Result ?? '*',
    white: parsed.headers.White ?? 'White',
    black: parsed.headers.Black ?? 'Black',
    whiteElo: parsed.headers.WhiteElo,
    blackElo: parsed.headers.BlackElo,
    opening: openingName(parsed.headers),
    eco: parsed.headers.ECO,
    timeControl: parsed.headers.TimeControl,
  };
}

export function isKnownBookMove(sequence: string[]): boolean {
  return knownBookLines.has(sequence.join(' '));
}

export function scoreLabel(cp: number | null): string {
  if (cp === null) return 'n/a';
  if (Math.abs(cp) >= 90000) return cp > 0 ? 'M' : '-M';
  const pawns = cp / 100;
  return `${pawns > 0 ? '+' : ''}${pawns.toFixed(1)}`;
}

export function moveToUci(move: Move): string {
  return `${move.from}${move.to}${move.promotion ?? ''}`;
}

export function uciToSan(fen: string, uci: string): string {
  if (!uci || uci === '(none)') return 'none';

  try {
    const game = new Chess(fen);
    const move = game.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci.slice(4, 5) || undefined,
    });
    return move.san;
  } catch {
    return uci;
  }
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

function openingName(headers: Record<string, string>): string | undefined {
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

function sideToMove(fen: string): 'w' | 'b' {
  return fen.split(' ')[1] === 'b' ? 'b' : 'w';
}

function scoreToWhiteCp(score: EngineScore | null, turn: 'w' | 'b'): number | null {
  if (!score) return null;

  const fromSideToMove =
    score.type === 'mate'
      ? Math.sign(score.value) * (100000 - Math.min(Math.abs(score.value), 1000))
      : score.value;

  return turn === 'w' ? fromSideToMove : -fromSideToMove;
}

function calculateLoss(
  mover: 'w' | 'b',
  evalBefore: number | null,
  evalAfter: number | null,
): number {
  if (evalBefore === null || evalAfter === null) return 0;
  const swing = mover === 'w' ? evalBefore - evalAfter : evalAfter - evalBefore;
  return Math.max(0, Math.round(swing));
}

function chooseClassification(params: {
  actualUci: string;
  bestMove: string;
  loss: number;
  move: Move;
  evalBefore: number | null;
  evalAfter: number | null;
  bookMove: boolean;
}): MoveClassification {
  const { actualUci, bestMove, loss, evalBefore, evalAfter, bookMove } = params;
  const isBestMove = bestMove && actualUci === bestMove;

  if (bookMove) return 'book';
  if (isBestMove || loss <= 8) return 'best';
  if (evalBefore !== null && Math.abs(evalBefore) > 90000 && Math.abs(evalAfter ?? 0) < 90000) {
    return 'missed mate';
  }

  if (params.move.before === new Chess().fen() && loss <= 180) {
    return 'book';
  }

  if (Number(params.move.before.split(' ')[5] ?? 1) <= 4 && loss <= 180) return 'good';
  if (loss <= 18 && evalBefore !== null && evalAfter !== null && Math.abs(evalAfter - evalBefore) >= 90) {
    return 'great';
  }
  if (loss <= 25) return 'excellent';
  if (loss <= 45) return 'excellent';
  if (loss <= 85) return 'good';
  if (loss <= 150) return 'inaccuracy';
  if (loss <= 300) return 'mistake';
  return 'blunder';
}

function feedbackFor(
  classification: MoveClassification,
  move: Move,
  bestMoveSan: string,
  loss: number,
): string {
  const side = move.color === 'w' ? 'White' : 'Black';
  const lossText = `${(loss / 100).toFixed(1)} pawns`;

  switch (classification) {
    case 'brilliant':
      return `${move.san} matches the engine choice and creates concrete play.`;
    case 'best':
      return `${side} found the engine's first choice.`;
    case 'great':
      return `${move.san} was very close to the engine's preferred move.`;
    case 'excellent':
      return `${move.san} keeps the position almost fully intact.`;
    case 'good':
      return `${move.san} is playable, with only a small concession.`;
    case 'inaccuracy':
      return `${move.san} drifts by about ${lossText}; ${bestMoveSan} was cleaner.`;
    case 'mistake':
      return `${move.san} gives up about ${lossText}. Look at ${bestMoveSan}.`;
    case 'blunder':
      return `${move.san} changes the position sharply. ${bestMoveSan} was the engine choice.`;
    case 'missed mate':
      return `${side} had a mating attack available. ${bestMoveSan} was the key move.`;
    case 'book':
      return `${move.san} follows known opening play.`;
    default:
      return `${bestMoveSan} was preferred.`;
  }
}

function fullMoveNumber(move: Move): number {
  return Number(move.before.split(' ')[5] || '1');
}

function calculateAccuracy(moves: ReviewMove[]): number {
  if (moves.length === 0) return 0;
  const average = moves.reduce((sum, move) => sum + moveAccuracy(move.loss), 0) / moves.length;
  return Number(average.toFixed(1));
}

function moveAccuracy(loss: number): number {
  return Math.max(0, Math.min(100, 103 * Math.exp(-loss / 220) - 3));
}

function makeEmptyCounts(): Record<MoveClassification, number> {
  return {
    book: 0,
    brilliant: 0,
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

const knownBookLines = new Set<string>([
  'e2e4',
  'd2d4',
  'c2c4',
  'g1f3',
  'e2e4 e7e5',
  'e2e4 c7c5',
  'e2e4 e7e6',
  'e2e4 c7c6',
  'e2e4 d7d6',
  'e2e4 g8f6',
  'd2d4 d7d5',
  'd2d4 g8f6',
  'c2c4 e7e5',
  'c2c4 g8f6',
  'g1f3 d7d5',
  'g1f3 g8f6',
  'e2e4 e7e5 g1f3',
  'e2e4 c7c5 g1f3',
  'e2e4 c7c6 g1f3',
  'e2e4 e7e6 d2d4',
  'e2e4 c7c6 d2d4',
  'e2e4 e7e5 g1f3 b8c6',
  'e2e4 e7e5 g1f3 g8f6',
  'd2d4 d7d5 c2c4',
  'd2d4 g8f6 c2c4',
  'd2d4 g8f6 c2c4 e7e6',
  'd2d4 g8f6 c2c4 g7g6',
  'e2e4 e7e5 g1f3 b8c6 f1c4',
  'e2e4 e7e5 g1f3 b8c6 f1b5',
  'e2e4 c7c5 g1f3 d7d6',
  'e2e4 c7c5 g1f3 b8c6',
  'e2e4 c7c5 g1f3 e7e6',
]);
