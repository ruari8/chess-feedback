import { memo } from 'react';
import { scoreLabel, winChance, type Color } from '../chess/review';

/** `whiteCp` is from White's point of view. Null hides the score, e.g. while solving. */
export const EvalBar = memo(function EvalBar({ whiteCp, orientation }: { whiteCp: number | null; orientation: Color }) {
  const share = Math.abs(whiteCp ?? 0) >= 90000 ? (whiteCp! > 0 ? 100 : 0) : winChance(whiteCp ?? 0);
  const whiteAhead = share >= 50;
  return (
    <div className={`eval-bar ${orientation === 'b' ? 'flipped' : ''}`} role="img" aria-label={whiteCp === null ? 'Evaluation hidden' : `Evaluation ${scoreLabel(whiteCp)}`}>
      <span style={{ transform: `scaleY(${share / 100})` }} />
      {whiteCp !== null ? <b className={whiteAhead ? 'white' : 'black'}>{scoreLabel(whiteCp).replace(/^[+-]/, '')}</b> : null}
    </div>
  );
});
