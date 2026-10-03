import { ChevronRight, Compass, Target } from 'lucide-react';
import { formatLine, moveLabel, scoreLabel, type ReviewMove } from '../chessReview';
import { classificationLabels, classificationTone } from '../classification';
import { ClassificationIcon } from './ClassificationIcon';

export function MoveDetail({
  move,
  pendingSan,
  isStart,
  canGoNext,
  onNext,
  onTryBest,
}: {
  move: ReviewMove | null;
  /** The move on the board when it has not been analysed yet. */
  pendingSan?: string;
  isStart: boolean;
  canGoNext: boolean;
  onNext: () => void;
  onTryBest: (move: ReviewMove) => void;
}) {
  if (!move) {
    return (
      <section className="move-detail card empty">
        <Target size={22} />
        <span>
          {pendingSan
            ? `Analysing ${pendingSan}…`
            : isStart
              ? 'Starting position. Step forward with → or click a move.'
              : 'No review yet'}
        </span>
        {isStart && canGoNext ? (
          <button type="button" className="command primary" onClick={onNext}>
            <ChevronRight size={18} />
            First move
          </button>
        ) : null}
      </section>
    );
  }

  const tone = classificationTone[move.classification];
  const playedBest = move.bestMove === move.uci || !move.bestMoveSan;

  return (
    <section className={`move-detail card ${tone}`}>
      <div className="detail-heading">
        <div>
          <span className={`badge ${tone}`}>
            <ClassificationIcon classification={move.classification} />
            {classificationLabels[move.classification]}
          </span>
          <h2>{moveLabel(move.before, move.san)}</h2>
        </div>
        <div className="eval-stack">
          <span>Eval</span>
          <strong>{scoreLabel(move.evalAfter)}</strong>
        </div>
      </div>
      <p>{move.note}</p>
      {!playedBest && move.bestLine.length > 0 ? (
        <p className="engine-line">
          <span>Engine line</span>
          {formatLine(move.before, move.bestLine.slice(0, 6))}
        </p>
      ) : null}
      <div className="review-actions">
        {playedBest ? (
          <span className="best-callout passive">
            <Target size={16} />
            Engine agrees
          </span>
        ) : (
          <button type="button" className="best-callout" onClick={() => onTryBest(move)}>
            <Compass size={16} />
            Explore {move.bestMoveSan}
          </button>
        )}
        <button type="button" className="command primary" onClick={onNext} disabled={!canGoNext}>
          Next
          <ChevronRight size={18} />
        </button>
      </div>
    </section>
  );
}
