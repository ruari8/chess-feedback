import { useState } from 'react';

export type TrendPoint = { value: number; label: string };

const [width, height, inset] = [320, 120, 8];

/** One series over time, with its start and latest value, and a readout on hover. */
export function TrendChart({ title, points, format = String }: { title: string; points: TrendPoint[]; format?: (value: number) => string }) {
  const [hover, setHover] = useState<number | null>(null);
  const values = points.map((point) => point.value);
  const [low, high] = [Math.min(...values), Math.max(...values)];
  const range = Math.max(high - low, 1);
  const x = (index: number) => (points.length === 1 ? width : (index / (points.length - 1)) * width);
  const y = (value: number) => height - inset - ((value - low) / range) * (height - inset * 2);
  const active = hover ?? points.length - 1;
  const change = points.at(-1)!.value - points[0].value;
  const signed = `${change > 0 ? '+' : ''}${format(change)}`;

  return (
    <figure className="trend">
      <figcaption>
        <h3>{title}</h3>
        <p className="numeric">
          <strong>{format(points[active].value)}</strong>
          <span className="muted small">{hover === null ? `${signed} over ${points.length} games` : points[hover].label}</span>
        </p>
      </figcaption>
      <div
        className="trend-plot"
        onPointerMove={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          setHover(Math.max(0, Math.min(points.length - 1, Math.round(((event.clientX - rect.left) / rect.width) * (points.length - 1)))));
        }}
        onPointerLeave={() => setHover(null)}
      >
        <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label={`${title}: from ${format(points[0].value)} to ${format(points.at(-1)!.value)}, lowest ${format(low)}, highest ${format(high)}`}>
          <line x1="0" x2={width} y1={y(high)} y2={y(high)} />
          <line x1="0" x2={width} y1={y(low)} y2={y(low)} />
          <polyline points={points.map((point, index) => `${x(index).toFixed(1)},${y(point.value).toFixed(1)}`).join(' ')} />
        </svg>
        <span className="trend-dot" style={{ left: `${(x(active) / width) * 100}%`, top: `${(y(points[active].value) / height) * 100}%` }} />
        <span className="trend-high numeric">{format(high)}</span>
        <span className="trend-low numeric">{format(low)}</span>
      </div>
    </figure>
  );
}
