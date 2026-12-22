import type { MoveClassification } from '../chess/review';

export const classificationNames: Record<MoveClassification, string> = {
  brilliant: 'Brilliant',
  great: 'Great',
  best: 'Best',
  excellent: 'Excellent',
  good: 'Good',
  book: 'Book',
  forced: 'Forced',
  inaccuracy: 'Inaccuracy',
  miss: 'Missed chance',
  mistake: 'Mistake',
  blunder: 'Blunder',
};
