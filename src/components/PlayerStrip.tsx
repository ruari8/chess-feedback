import { memo } from 'react';
import type { Color } from '../chess/review';

export const PlayerStrip = memo(function PlayerStrip({
  name,
  elo,
  color,
  clock,
  lead,
  toMove,
}: {
  name: string;
  elo?: number;
  color: Color;
  /** Seconds left, when the game had clocks. */
  clock?: number;
  /** Material lead in pawns, shown for the side that's ahead. */
  lead: number;
  toMove: boolean;
}) {
  return (
    <div className="player">
      <span className={`player-side ${color}`} aria-label={color === 'w' ? 'White' : 'Black'} role="img" />
      <strong>{name}</strong>
      {elo ? <span className="muted numeric">{elo}</span> : null}
      {lead > 0 ? <span className="player-lead numeric">+{lead}</span> : null}
      {clock !== undefined ? <span className={`player-clock numeric ${toMove ? 'on' : ''} ${clock < 30 ? 'low' : ''}`}>{formatClock(clock)}</span> : null}
    </div>
  );
});

function formatClock(seconds: number): string {
  const whole = Math.floor(seconds);
  const minutes = Math.floor(whole / 60);
  return `${minutes}:${String(whole % 60).padStart(2, '0')}`;
}
