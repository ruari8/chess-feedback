import type { MoveClassification } from '../chess/review';

const marks: Partial<Record<MoveClassification, string>> = {
  brilliant: '!!',
  great: '!',
  inaccuracy: '?!',
  mistake: '?',
  blunder: '??',
};

/** Paths for the quieter classes, on a 24 unit grid. */
const shapes: Partial<Record<MoveClassification, string>> = {
  best: 'M12 5.2l2 4.3 4.7.6-3.5 3.2.9 4.7L12 15.7 7.9 18l.9-4.7-3.5-3.2 4.7-.6z',
  excellent: 'M7 12.4l3.4 3.4L17 9.2',
  good: 'M7 12.4l3.4 3.4L17 9.2',
  book: 'M12 8.2v9M12 8.2c-1.3-1-3-1.4-5-1.4v8.9c2 0 3.7.5 5 1.5 1.3-1 3-1.5 5-1.5V6.8c-2 0-3.7.4-5 1.4z',
  forced: 'M7 12h9.5M12.8 8.3L16.5 12l-3.7 3.7',
  miss: 'M8.2 8.2l7.6 7.6M15.8 8.2l-7.6 7.6',
};

/** The accent is a right move, a hollow ring is one left behind, and hot colours are damage. */
export function Glyph({ classification }: { classification: MoveClassification }) {
  const text = marks[classification];
  const shape = shapes[classification];
  return (
    <svg className={`glyph ${classification}`} viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="10.5" />
      {shape ? <path d={shape} /> : null}
      {text ? (
        <text x="12" y="12.5" textAnchor="middle" dominantBaseline="central">
          {text}
        </text>
      ) : null}
    </svg>
  );
}
