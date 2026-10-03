import { useEffect, useRef } from 'react';
import type { Move } from 'chess.js';
import type { ReviewMove } from '../chessReview';
import { classificationGlyph, classificationLabels, classificationTone } from '../classification';

export function MoveList({
  moves,
  reviewed,
  ply,
  onSelect,
}: {
  moves: Move[];
  reviewed: ReviewMove[];
  /** Number of moves played on the board; the active move is moves[ply - 1]. */
  ply: number;
  onSelect: (ply: number) => void;
}) {
  const tableRef = useRef<HTMLDivElement>(null);
  const rows: Array<{ number: number; white?: number; black?: number }> = [];

  moves.forEach((move, index) => {
    const number = Number(move.before.split(' ')[5] || 1);
    const last = rows.at(-1);
    const row = last?.number === number ? last : { number };
    if (row !== last) rows.push(row);
    if (move.color === 'w') row.white = index + 1;
    else row.black = index + 1;
  });

  useEffect(() => {
    tableRef.current
      ?.querySelector<HTMLElement>('.move-chip.active')
      ?.scrollIntoView({ block: 'nearest' });
  }, [ply]);

  const chip = (movePly?: number) => {
    if (!movePly) return <span />;
    const move = moves[movePly - 1];
    const review = reviewed[movePly - 1];
    const tone = review ? classificationTone[review.classification] : 'pending';
    const glyph = review ? classificationGlyph[review.classification] : undefined;

    return (
      <button
        type="button"
        className={`move-chip ${tone} ${ply === movePly ? 'active' : ''}`}
        onClick={() => onSelect(movePly)}
        title={review ? classificationLabels[review.classification] : 'Not analysed yet'}
      >
        <i aria-hidden="true" />
        <span>{move.san}</span>
        {glyph ? <b>{glyph}</b> : null}
      </button>
    );
  };

  return (
    <section className="move-list card" aria-label="Move list">
      <div className="move-table" ref={tableRef}>
        {rows.length === 0 ? (
          <p className="muted">Paste a game and press Analyze.</p>
        ) : (
          rows.map((row) => (
            <div className="move-row" key={row.number}>
              <span className="move-number">{row.number}.</span>
              {chip(row.white)}
              {chip(row.black)}
            </div>
          ))
        )}
      </div>
    </section>
  );
}
