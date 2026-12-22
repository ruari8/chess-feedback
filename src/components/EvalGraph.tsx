import { memo, useState } from 'react';
import { moveLabel, scoreLabel, winChance, type ReviewMove } from '../chess/review';
import { classificationNames } from './classificationNames';

const [width, height] = [400, 84];
const marked = new Set(['brilliant', 'great', 'miss', 'mistake', 'blunder']);

/** Winning chances over the game. White fills from the bottom. Click to jump to a move. */
export const EvalGraph = memo(function EvalGraph({
  moves,
  total,
  ply,
  onSelect,
}: {
  moves: ReviewMove[];
  total: number;
  ply: number;
  onSelect: (ply: number) => void;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const span = Math.max(1, total);
  const x = (at: number) => (at / span) * width;
  const y = (cp: number | null) => height - (winChance(cp ?? 0) / 100) * height;
  const line = moves.length ? [`0,${y(moves[0].evalBefore)}`, ...moves.map((move) => `${x(move.ply)},${y(move.evalAfter)}`)] : [];
  const at = (event: { clientX: number; currentTarget: Element }) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(moves.length, Math.round(((event.clientX - rect.left) / rect.width) * span)));
  };
  const hovered = hover ? moves[hover - 1] : null;

  return (
    <figure className="eval-graph" onClick={(event) => onSelect(at(event))} onPointerMove={(event) => setHover(at(event))} onPointerLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label="Winning chances over the game">
        {line.length ? <polygon points={`0,${height} ${line.join(' ')} ${x(moves.length)},${height}`} /> : null}
        <line x1="0" x2={width} y1={height / 2} y2={height / 2} vectorEffect="non-scaling-stroke" />
      </svg>
      <span className="graph-cursor" style={{ left: `${(ply / span) * 100}%` }} />
      {moves.map((move) =>
        marked.has(move.classification) ? (
          <span
            key={move.ply}
            className={`graph-dot ${move.classification}`}
            style={{ left: `${(move.ply / span) * 100}%`, top: `${(y(move.evalAfter) / height) * 100}%` }}
          />
        ) : null,
      )}
      {hovered ? (
        <figcaption className={hover! > span / 2 ? 'left' : ''} style={{ left: `${(hover! / span) * 100}%` }}>
          <b>{moveLabel(hovered.before, hovered.san)}</b> {scoreLabel(hovered.evalAfter)}
          <span>{classificationNames[hovered.classification]}</span>
        </figcaption>
      ) : null}
    </figure>
  );
});
