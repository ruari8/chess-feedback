import type { MoveClassification } from './chessReview';

export const classificationLabels: Record<MoveClassification, string> = {
  book: 'Book',
  best: 'Best',
  great: 'Great',
  excellent: 'Excellent',
  good: 'Good',
  inaccuracy: 'Inaccuracy',
  mistake: 'Mistake',
  blunder: 'Blunder',
  'missed mate': 'Missed mate',
};

/** CSS class used for colours. */
export const classificationTone: Record<MoveClassification, string> = {
  book: 'book',
  best: 'best',
  great: 'great',
  excellent: 'excellent',
  good: 'good',
  inaccuracy: 'inaccuracy',
  mistake: 'mistake',
  blunder: 'blunder',
  'missed mate': 'blunder',
};

/** Standard annotation symbols, shown in the move list. */
export const classificationGlyph: Partial<Record<MoveClassification, string>> = {
  great: '!',
  inaccuracy: '?!',
  mistake: '?',
  blunder: '??',
  'missed mate': '?',
};
