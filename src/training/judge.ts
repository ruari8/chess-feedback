import { Chess } from 'chess.js';
import { explainMove, mateReply } from '../chess/coach';
import { evaluatePosition, mateIn, moveToUci, reviewMove, uciToSan, winChanceFor, type ReviewMove } from '../chess/review';
import { opposite } from '../chess/board';
import type { EngineAnalysis } from '../chess/engine';
import { liveEngine } from '../data/reviewer';

export type Verdict = {
  result: 'best' | 'good' | 'better' | 'wrong';
  headline: string;
  text: string;
  /** The answer that refutes a wrong move. */
  replyUci?: string;
};

const quick = { depth: 15, nodes: 300_000 };

/** Judges a second try at a position from a reviewed game. */
export async function judgeRetry(original: ReviewMove, uci: string, signal: AbortSignal): Promise<Verdict> {
  const move = playUci(original.before, uci);
  if (uci === original.bestUci) {
    return { result: 'best', headline: "That's it", text: ideaText({ ...original, uci, san: move.san, classification: 'best' }) };
  }

  if (uci === original.uci) {
    return { result: 'wrong', headline: "That's what you played", text: explainWrong(original), replyUci: original.replyPv[0] };
  }

  const after = await liveEngine().analyze(move.after, { ...quick, signal });
  const winAfter = winChanceFor(original.color, evaluatePosition(move.after, after));
  if (winAfter >= original.winBefore - 4) {
    return { result: 'good', headline: 'That works too', text: `${move.san} is about as strong as ${original.bestSan}, the engine's pick.` };
  }

  const judged = reviewMove({ ply: original.ply, move, before: knownAnalysis(original.before, original), after });
  const explained = explainWrong(judged);
  if (winAfter > original.winAfter + 8) {
    return { result: 'better', headline: 'Better than the game, but not it', text: explained, replyUci: after.lines[0]?.pv[0] };
  }
  return { result: 'wrong', headline: 'Not this one', text: explained, replyUci: after.lines[0]?.pv[0] };
}

/** Explains why a move fails in a puzzle, where only the solution line is known. */
export async function explainPuzzleMiss(fen: string, uci: string, signal: AbortSignal): Promise<{ text: string; replyUci?: string }> {
  const move = playUci(fen, uci);
  const engine = liveEngine();
  const [before, after] = await Promise.all([
    engine.analyze(fen, { ...quick, signal }),
    engine.analyze(move.after, { ...quick, signal }),
  ]);
  const judged = reviewMove({ ply: 1, move, before, after });
  return { text: explainWrong(judged), replyUci: after.lines[0]?.pv[0] };
}

/** The coach's explanation without the sentences that give the answer away. */
function explainWrong(move: ReviewMove): string {
  const mated = mateIn(opposite(move.color), move.evalAfter);
  const reply = move.replyPv[0] && uciToSan(move.after, move.replyPv[0]);
  if (mated !== null && reply) return mateReply(move.san, reply, mated);
  if (move.classification === 'blunder' || move.classification === 'mistake' || move.classification === 'inaccuracy') {
    const { body, tag } = explainMove(move, move.color);
    if (!tag?.startsWith('missed')) return body[0];
  }
  return move.winAfter >= 55 ? `${move.san} keeps you better, but there's something much stronger.` : `${move.san} lets the chance go. There's something much stronger.`;
}

function ideaText(move: ReviewMove): string {
  return explainMove(move, move.color).body[0];
}

function knownAnalysis(fen: string, move: ReviewMove): EngineAnalysis {
  const cp = move.evalBefore ?? 0;
  const mine = move.color === 'w' ? cp : -cp;
  const score =
    Math.abs(mine) >= 90000
      ? { type: 'mate' as const, value: Math.sign(mine) * (100000 - Math.abs(mine)) }
      : { type: 'cp' as const, value: mine };
  return { fen, bestMove: move.bestUci, depth: quick.depth, lines: [{ score, depth: quick.depth, pv: move.bestPv }] };
}

export function playUci(fen: string, uci: string) {
  return new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
}

export const fenAfter = (fen: string, uci: string) => playUci(fen, uci).after;
export const legalUcis = (fen: string) => new Chess(fen).moves({ verbose: true }).map(moveToUci);
