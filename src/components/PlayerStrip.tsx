import { memo } from 'react';
import { opposite, pieceName } from '../chess/board';
import type { Color } from '../chess/review';

export const PlayerStrip = memo(function PlayerStrip({
  name,
  elo,
  color,
  clock,
  taken,
  lead,
  toMove,
}: {
  name: string;
  elo?: number;
  color: Color;
  /** Seconds left, when the game had clocks. */
  clock?: number;
  /** Pieces this side has captured, as letters from pawns up. */
  taken: string;
  /** Material lead in pawns, shown for the side that's ahead. */
  lead: number;
  toMove: boolean;
}) {
  return (
    <div className="player">
      <span className={`player-side ${color}`} aria-label={color === 'w' ? 'White' : 'Black'} role="img" />
      <strong>{name}</strong>
      {elo ? <span className="muted numeric">{elo}</span> : null}
      <span className="player-material">
        {taken ? <Taken pieces={taken} color={opposite(color)} /> : null}
        {lead > 0 ? (
          <span className="player-lead numeric" title="Points ahead in pieces">
            +{lead}
          </span>
        ) : null}
      </span>
      {clock !== undefined ? <span className={`player-clock numeric ${toMove ? 'on' : ''} ${clock < 30 ? 'low' : ''}`}>{formatClock(clock)}</span> : null}
    </div>
  );
});

function Taken({ pieces, color }: { pieces: string; color: Color }) {
  const kinds = [...new Set(pieces)].map((kind) => ({ kind, count: pieces.split(kind).length - 1 }));
  const spoken = kinds.map(({ kind, count }) => `${count} ${pieceName(kind)}${count > 1 ? 's' : ''}`).join(', ');
  return (
    <span className="taken" role="img" aria-label={`Captured ${spoken}`} title={`Captured ${spoken}`}>
      {kinds.map(({ kind, count }) => (
        <span key={kind} className="taken-kind">
          {Array.from({ length: count }, (_, index) => (
            <span key={index} className={`${color}${kind.toUpperCase()}`} />
          ))}
        </span>
      ))}
    </span>
  );
}

function formatClock(seconds: number): string {
  const whole = Math.floor(seconds);
  const minutes = Math.floor(whole / 60);
  return `${minutes}:${String(whole % 60).padStart(2, '0')}`;
}
