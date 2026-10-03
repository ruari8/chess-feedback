export function PlayerStrip({
  name,
  elo,
  clock,
  color,
  isYou,
  toMove,
  position,
}: {
  name: string;
  elo?: string;
  clock: string;
  color: 'w' | 'b';
  isYou: boolean;
  toMove: boolean;
  position: 'top' | 'bottom';
}) {
  return (
    <div className={`player-strip ${position} ${toMove ? 'active' : ''}`}>
      <div className="player-avatar" aria-hidden="true">
        {color === 'w' ? '♙' : '♟'}
      </div>
      <div className="player-meta">
        <strong>
          {name}
          {elo ? <span> ({elo})</span> : null}
          {isYou ? <em>You</em> : null}
        </strong>
      </div>
      <div className="clock-pill">{clock}</div>
    </div>
  );
}
