import { scoreLabel, winChance } from '../chessReview';

/** Vertical evaluation bar. `whiteCp` is from White's point of view. */
export function EvalBar({
  whiteCp,
  orientation,
}: {
  whiteCp: number | null;
  orientation: 'white' | 'black';
}) {
  const whiteShare = whiteCp === null ? 50 : winChance(whiteCp);
  const label = scoreLabel(whiteCp);
  const whiteAhead = (whiteCp ?? 0) >= 0;

  return (
    <div
      className={`eval-bar ${orientation === 'black' ? 'flipped' : ''}`}
      role="meter"
      aria-label="Evaluation"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(whiteShare)}
      aria-valuetext={label}
    >
      <span className="eval-bar-white" style={{ height: `${whiteShare}%` }} />
      {whiteCp === null ? null : (
        <strong className={whiteAhead ? 'white-label' : 'black-label'}>{label.replace(/^\+/, '')}</strong>
      )}
    </div>
  );
}
