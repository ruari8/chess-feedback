import { Dumbbell } from 'lucide-react';
import type { Color, ReviewSummary, SideStats } from '../chessReview';

export function SummaryCard({
  summary,
  userColor,
  userKnown,
  complete,
  practiceCount,
  onPractice,
}: {
  summary: ReviewSummary | null;
  userColor: Color;
  /** False when the user's side is only a guess from board orientation. */
  userKnown: boolean;
  complete: boolean;
  practiceCount: number;
  onPractice: () => void;
}) {
  const you = userColor === 'w' ? summary?.white : summary?.black;
  const them = userColor === 'w' ? summary?.black : summary?.white;
  const side = userColor === 'w' ? 'White' : 'Black';

  return (
    <section className="summary-card card" aria-label="Summary">
      <div className="summary-scores">
        <div>
          <span>{userKnown ? `You · ${side}` : side}</span>
          <strong>{you && complete ? `${you.accuracy}%` : '–'}</strong>
        </div>
        <div>
          <span>{userKnown ? 'Opponent' : side === 'White' ? 'Black' : 'White'}</span>
          <strong>{them && complete ? `${them.accuracy}%` : '–'}</strong>
        </div>
        <div>
          <span>Result</span>
          <strong>{summary?.result ?? '–'}</strong>
        </div>
      </div>
      {you && complete ? (
        <div className="summary-footer">
          <span className="summary-counts">{countsText(you)}</span>
          {practiceCount > 0 ? (
            <button type="button" className="command primary small" onClick={onPractice}>
              <Dumbbell size={15} />
              Practice {practiceCount === 1 ? 'mistake' : `${practiceCount} mistakes`}
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function countsText(stats: SideStats): string {
  const parts = [
    plural(stats.counts.blunder + stats.counts['missed mate'], 'blunder'),
    plural(stats.counts.mistake, 'mistake'),
    plural(stats.counts.inaccuracy, 'inaccuracy', 'inaccuracies'),
  ].filter(Boolean);

  return parts.length ? parts.join(' · ') : 'No mistakes. Clean game.';
}

function plural(count: number, one: string, many = `${one}s`): string {
  if (count === 0) return '';
  return `${count} ${count === 1 ? one : many}`;
}
