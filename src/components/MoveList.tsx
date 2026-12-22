import { memo, useEffect, useRef } from 'react';
import type { Move } from 'chess.js';
import { fullMoveNumber, type ReviewMove } from '../chess/review';
import { classificationNames } from './classificationNames';
import { Glyph } from './Glyph';

/** Only these get an icon in the list. Marking every move would bury the ones that matter. */
const notable = new Set(['brilliant', 'great', 'inaccuracy', 'miss', 'mistake', 'blunder']);

export const MoveList = memo(function MoveList({
  moves,
  reviewed,
  ply,
  onSelect,
}: {
  moves: Move[];
  reviewed: ReviewMove[];
  ply: number;
  onSelect: (ply: number) => void;
}) {
  const listRef = useRef<HTMLOListElement>(null);
  // The explanation above resizes the list once the move has been reviewed.
  const explained = reviewed.length >= ply;

  useEffect(() => {
    const list = listRef.current;
    const active = list?.querySelector<HTMLElement>('[aria-current]');
    if (!list) return;
    // Scrolls only the list. scrollIntoView would drag the whole page along on small screens.
    if (!active) list.scrollTop = 0;
    else if (active.offsetTop < list.scrollTop + 40 || active.offsetTop > list.scrollTop + list.clientHeight - 80) {
      list.scrollTop = active.offsetTop - list.clientHeight / 2;
    }
  }, [ply, explained]);

  const rows: Array<{ number: number; plies: Array<number | null> }> = [];
  moves.forEach((move, index) => {
    const number = fullMoveNumber(move.before);
    if (move.color === 'w') rows.push({ number, plies: [index + 1, null] });
    else if (rows.at(-1)?.number === number) rows.at(-1)!.plies[1] = index + 1;
    else rows.push({ number, plies: [null, index + 1] });
  });

  return (
    <ol className="move-list" ref={listRef}>
      {rows.map((row) => (
        <li key={row.number}>
          <span className="move-number numeric">{row.number}</span>
          {row.plies.map((at, side) =>
            at === null ? (
              <span key={side} />
            ) : (
              <MoveButton key={side} ply={at} san={moves[at - 1].san} review={reviewed[at - 1]} active={ply === at} onSelect={onSelect} />
            ),
          )}
        </li>
      ))}
    </ol>
  );
});

const MoveButton = memo(function MoveButton({
  ply,
  san,
  review,
  active,
  onSelect,
}: {
  ply: number;
  san: string;
  review?: ReviewMove;
  active: boolean;
  onSelect: (ply: number) => void;
}) {
  const name = review ? classificationNames[review.classification] : '';
  return (
    <button type="button" className={review ? '' : 'pending'} aria-current={active ? 'true' : undefined} onClick={() => onSelect(ply)} title={name}>
      {san}
      {review && notable.has(review.classification) ? <Glyph classification={review.classification} /> : null}
    </button>
  );
});
