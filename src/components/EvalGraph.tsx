import type { ReviewMove } from '../chessReview';
import { winChance } from '../chessReview';
import { classificationTone } from '../classification';

const width = 420;
const height = 72;

/** Winning-chance graph over the game. Click a point to jump to that move. */
export function EvalGraph({
  reviewed,
  totalMoves,
  ply,
  onSelect,
}: {
  reviewed: ReviewMove[];
  totalMoves: number;
  ply: number;
  onSelect: (ply: number) => void;
}) {
  if (reviewed.length === 0) return null;

  const span = Math.max(1, totalMoves);
  const x = (movePly: number) => (movePly / span) * width;
  const y = (whiteCp: number | null) => height - (winChance(whiteCp ?? 0) / 100) * height;

  const start = { x: 0, y: y(reviewed[0].evalBefore) };
  const points = reviewed.map((move) => ({ x: x(move.ply), y: y(move.evalAfter), move }));
  const outline = [start, ...points].map((point) => `${point.x},${point.y}`).join(' ');
  const area = `0,${height} ${outline} ${points.at(-1)!.x},${height}`;
  const marked = points.filter(({ move }) =>
    ['inaccuracy', 'mistake', 'blunder', 'missed mate', 'great'].includes(move.classification),
  );

  return (
    <section className="eval-graph" aria-label="Evaluation graph">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        role="img"
        aria-label="Winning chances over the game. Click to jump to a move."
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          const target = Math.round(((event.clientX - rect.left) / rect.width) * span);
          onSelect(Math.max(0, Math.min(reviewed.length, target)));
        }}
      >
        <rect x="0" y="0" width={width} height={height} className="graph-black" />
        <polygon points={area} className="graph-white" />
        <line x1="0" y1={height / 2} x2={width} y2={height / 2} className="graph-zero" />
        {ply > 0 ? (
          <line
            x1={x(ply)}
            y1="0"
            x2={x(ply)}
            y2={height}
            className="graph-active-line"
            vectorEffect="non-scaling-stroke"
          />
        ) : null}
      </svg>
      {/* Dots live outside the stretched SVG so they stay round. */}
      {marked.map(({ x: cx, y: cy, move }) => (
        <span
          key={move.ply}
          className={`graph-dot ${classificationTone[move.classification]}`}
          style={{ left: `${(cx / width) * 100}%`, top: `${(cy / height) * 100}%` }}
          aria-hidden="true"
        />
      ))}
    </section>
  );
}
