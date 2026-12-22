import { Undo2, X } from 'lucide-react';
import type { EngineAnalysis } from '../chess/engine';
import { lineFen, type Line } from '../chess/line';
import { lineLabels, pvToSan, scoreLabel, scoreToWhiteCp } from '../chess/review';

/** Trying out a line, with the engine's top three alongside. */
export function LinePanel({
  line,
  analysis,
  searching,
  onChange,
  onPlay,
  onClose,
}: {
  line: Line;
  analysis: EngineAnalysis | null;
  searching: boolean;
  onChange: (line: Line) => void;
  onPlay: (uci: string) => void;
  onClose: () => void;
}) {
  const fen = lineFen(line);
  const labels = lineLabels(line.startFen, line.moves.map((move) => move.san));
  const lines = analysis?.lines ?? [];

  return (
    <div className="coach">
      <h2>Trying a line</h2>
      <div className="chips">
        <button type="button" aria-current={line.cursor === 0 ? 'true' : undefined} onClick={() => onChange({ ...line, cursor: 0 })}>
          Start
        </button>
        {labels.map((label, index) => (
          <button key={`${index}-${label}`} type="button" aria-current={line.cursor === index + 1 ? 'true' : undefined} onClick={() => onChange({ ...line, cursor: index + 1 })}>
            {label}
          </button>
        ))}
      </div>

      <div className="engine-lines">
        <p className="small muted">{searching ? `Best moves here, depth ${analysis?.depth ?? 0}` : lines.length ? `Best moves here, depth ${analysis!.depth}` : 'The game is over here.'}</p>
        {lines.map((item, index) => {
          const sans = pvToSan(fen, item.pv, 6);
          if (sans.length === 0) return null;
          return (
            <button key={index} type="button" onClick={() => onPlay(item.pv[0])} title="Play this move">
              <b className="numeric">{scoreLabel(scoreToWhiteCp(item.score, fen))}</b>
              <span>{lineLabels(fen, sans).join(' ')}</span>
            </button>
          );
        })}
      </div>

      <div className="actions">
        <button type="button" className="button primary" onClick={onClose}>
          <X size={17} aria-hidden="true" />
          Back to the game
        </button>
        <button type="button" className="button" disabled={line.cursor === 0} onClick={() => onChange({ ...line, moves: line.moves.slice(0, line.cursor - 1), cursor: line.cursor - 1 })}>
          <Undo2 size={17} aria-hidden="true" />
          Take back
        </button>
      </div>
      <p className="small muted">Move any piece to try your own idea.</p>
    </div>
  );
}
