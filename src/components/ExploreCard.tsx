import { Compass, Play, Undo2, X } from 'lucide-react';
import { formatLine, pvToSan, scoreLabel, scoreToWhiteCp, sideToMove } from '../chessReview';
import type { EngineAnalysis } from '../engine';
import { explorationFen, type Exploration } from '../exploration';

export function ExploreCard({
  exploration,
  analysis,
  searching,
  comparison,
  onCursor,
  onPlay,
  onUndo,
  onExit,
}: {
  exploration: Exploration;
  analysis: EngineAnalysis | null;
  searching: boolean;
  /** One-line comparison of the explored move with what was played in the game. */
  comparison: string | null;
  onCursor: (cursor: number) => void;
  onPlay: (uci: string) => void;
  onUndo: () => void;
  onExit: () => void;
}) {
  const fen = explorationFen(exploration);
  const lines = analysis?.lines ?? [];
  const best = lines[0];
  const whiteCp = best ? scoreToWhiteCp(best.score, fen) : null;
  const gameOver = analysis !== null && !searching && lines.length === 0;
  const moveNumberFen = exploration.startFen;

  return (
    <section className="explore-card card" aria-label="Exploring a line">
      <div className="explore-head">
        <span className="kicker">
          <Compass size={15} />
          Exploring
        </span>
        <button type="button" className="ghost-button" onClick={onExit} title="Back to game (Esc)">
          <X size={16} />
          Back to game
        </button>
      </div>

      <div className="line-chips" aria-label="Your line">
        <button
          type="button"
          className={`line-chip ${exploration.cursor === 0 ? 'active' : ''}`}
          onClick={() => onCursor(0)}
        >
          Start
        </button>
        {formatLine(moveNumberFen, exploration.moves.map((move) => move.san))
          .split(' ')
          .map((label, index) => (
            <button
              key={`${index}-${label}`}
              type="button"
              className={`line-chip ${exploration.cursor === index + 1 ? 'active' : ''}`}
              onClick={() => onCursor(index + 1)}
            >
              {label}
            </button>
          ))}
      </div>

      <div className="explore-eval">
        <strong>{gameOver ? 'Game over' : scoreLabel(whiteCp)}</strong>
        <span>
          {searching ? `Thinking… depth ${analysis?.depth ?? 0}` : analysis ? `Depth ${analysis.depth}` : ''}
        </span>
      </div>
      {comparison ? <p className="comparison">{comparison}</p> : null}

      {lines.length > 0 ? (
        <ol className="top-lines" aria-label="Engine lines">
          {lines.map((line, index) => {
            const sans = pvToSan(fen, line.pv, 6);
            if (sans.length === 0) return null;
            return (
              <li key={`${index}-${line.pv[0]}`}>
                <button type="button" onClick={() => onPlay(line.pv[0])} title="Play this move">
                  <b>{scoreLabel(scoreToWhiteCp(line.score, fen))}</b>
                  <span>{formatLine(fen, sans)}</span>
                </button>
              </li>
            );
          })}
        </ol>
      ) : null}

      <div className="explore-actions">
        <button type="button" className="command" onClick={onUndo} disabled={exploration.cursor === 0}>
          <Undo2 size={16} />
          Undo
        </button>
        <button
          type="button"
          className="command primary"
          onClick={() => best && onPlay(best.pv[0])}
          disabled={!best?.pv[0]}
        >
          <Play size={16} />
          {sideToMove(fen) === 'w' ? 'White' : 'Black'}'s best
        </button>
      </div>
      <p className="muted small">Drag or click pieces to try your own moves. ← → step through the line.</p>
    </section>
  );
}
