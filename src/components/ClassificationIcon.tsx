import { BookOpen, CheckCircle2, HelpCircle, Star, XCircle } from 'lucide-react';
import type { MoveClassification } from '../chessReview';

export function ClassificationIcon({ classification }: { classification: MoveClassification }) {
  if (classification === 'book') return <BookOpen size={16} />;
  if (classification === 'great') return <Star size={16} />;
  if (classification === 'best' || classification === 'excellent' || classification === 'good') {
    return <CheckCircle2 size={16} />;
  }
  if (classification === 'inaccuracy') return <HelpCircle size={16} />;
  return <XCircle size={16} />;
}
