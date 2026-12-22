import { explainMove, phaseOf, type ErrorTag, type Phase } from '../chess/coach';
import { isError, sideStats, type Color, type MoveClassification, type ReviewMove } from '../chess/review';

/** The part of a finished review that Progress needs, small enough to keep every game in memory. */
export type Digest = {
  gameId: string;
  /** Null when we don't know which side the user played; those games are left out of Progress. */
  you: Color | null;
  accuracy: { w: number; b: number };
  counts: Partial<Record<MoveClassification, number>>;
  errors: DigestError[];
  /** Your moves and errors by phase and by time spent. */
  phases: Record<Phase, Tally>;
  speeds: Tally[];
};

export type Tally = { moves: number; errors: number };

export type DigestError = {
  ply: number;
  san: string;
  classification: MoveClassification;
  tag: ErrorTag;
  theme: string;
  /** Winning chances thrown away, 0-100. */
  loss: number;
  spent?: number;
  clock?: number;
};

/** Upper bounds in seconds for the time-spent groups. The last group has no limit. */
export const speedLimits = [3, 8, 20, Infinity];
export const speedLabels = ['Under 3s', '3 to 8s', '8 to 20s', 'Over 20s'];

export function digestReview(gameId: string, moves: ReviewMove[], you: Color | null): Digest {
  const side = you ?? 'w';
  const tally = (): Tally => ({ moves: 0, errors: 0 });
  const digest: Digest = {
    gameId,
    you,
    accuracy: { w: sideStats(moves, 'w').accuracy, b: sideStats(moves, 'b').accuracy },
    counts: sideStats(moves, side).counts,
    errors: [],
    phases: { opening: tally(), middlegame: tally(), endgame: tally() },
    speeds: speedLimits.map(tally),
  };

  for (const move of moves) {
    if (move.color !== side) continue;
    const error = isError(move);
    const groups = [digest.phases[phaseOf(move.before)]];
    // Book and forced moves are meant to be quick, so they'd hide what rushing costs.
    if (move.spent !== undefined && move.classification !== 'book' && move.classification !== 'forced') {
      groups.push(digest.speeds[speedLimits.findIndex((limit) => move.spent! < limit)]);
    }
    for (const group of groups) {
      group.moves += 1;
      if (error) group.errors += 1;
    }
    if (!error) continue;

    const { tag, theme } = explainMove(move, side);
    digest.errors.push({
      ply: move.ply,
      san: move.san,
      classification: move.classification,
      tag: tag ?? 'positional',
      theme: theme ?? 'mix',
      loss: Math.round(move.winBefore - move.winAfter),
      spent: move.spent,
      clock: move.clock,
    });
  }
  return digest;
}
