import { ChevronRight, Compass, Dumbbell, Eye, Lightbulb, RotateCcw, X } from 'lucide-react';
import { formatLine, moveLabel, type ReviewMove } from '../chessReview';
import type { LineMove } from '../exploration';
import { classificationLabels } from '../classification';

export type PracticeStatus = 'solving' | 'checking' | 'correct' | 'partial' | 'wrong' | 'revealed';

export type PracticeState = {
  /** Game plies of the moves being practised. */
  plies: number[];
  index: number;
  attempt: LineMove | null;
  status: PracticeStatus;
  feedback: string;
  hint: boolean;
  /** True once a hint or a wrong try was used on the current puzzle. */
  struggled: boolean;
  /** The opponent's answer to a wrong attempt, shown as an arrow. */
  replyUci?: string;
  /** How each puzzle went, keyed by ply. */
  results: Record<number, 'first' | 'later' | 'revealed'>;
};

export function PracticeCard({
  practice,
  move,
  onHint,
  onReveal,
  onRetry,
  onNext,
  onExplore,
  onRestart,
  onExit,
}: {
  practice: PracticeState;
  move: ReviewMove | null;
  onHint: () => void;
  onReveal: () => void;
  onRetry: () => void;
  onNext: () => void;
  onExplore: () => void;
  onRestart: () => void;
  onExit: () => void;
}) {
  const total = practice.plies.length;
  const finished = practice.index >= total;

  const head = (
    <div className="explore-head">
      <span className="kicker">
        <Dumbbell size={15} />
        Practice {finished ? '' : `${practice.index + 1} of ${total}`}
      </span>
      <button type="button" className="ghost-button" onClick={onExit} title="Back to game (Esc)">
        <X size={16} />
        Back to game
      </button>
    </div>
  );

  const dots = (
    <div className="practice-dots" aria-hidden="true">
      {practice.plies.map((ply, index) => (
        <span
          key={ply}
          className={`${practice.results[ply] ?? ''} ${index === practice.index ? 'current' : ''}`}
        />
      ))}
    </div>
  );

  if (finished || !move) {
    const firstTry = Object.values(practice.results).filter((result) => result === 'first').length;
    return (
      <section className="practice-card card" aria-label="Practice">
        {head}
        {dots}
        <h2>
          {firstTry} of {total} solved first try
        </h2>
        <p>
          {firstTry === total
            ? 'Every one. You can see these now, so the next step is spotting them over the board.'
            : 'Run it again until the right move feels obvious. That is what makes it stick.'}
        </p>
        <div className="explore-actions">
          <button type="button" className="command" onClick={onRestart}>
            <RotateCcw size={16} />
            Again
          </button>
          <button type="button" className="command primary" onClick={onExit}>
            Done
          </button>
        </div>
      </section>
    );
  }

  const side = move.color === 'w' ? 'White' : 'Black';
  const solved = practice.status === 'correct' || practice.status === 'revealed';
  const canTry = practice.status === 'solving';

  return (
    <section className="practice-card card" aria-label="Practice">
      {head}
      {dots}
      <p className="practice-prompt">
        In the game you played <strong>{moveLabel(move.before, move.san)}</strong> ({classificationLabels[move.classification].toLowerCase()}).
        Find a better move for {side}.
      </p>

      {practice.feedback ? (
        <p className={`practice-feedback ${practice.status}`} role="status">
          {practice.feedback}
        </p>
      ) : null}

      {solved ? (
        <p className="engine-line">
          <span>Engine line</span>
          {formatLine(move.before, move.bestLine.slice(0, 6))}
        </p>
      ) : null}

      <div className="explore-actions">
        {solved ? (
          <>
            <button type="button" className="command" onClick={onExplore}>
              <Compass size={16} />
              Explore
            </button>
            <button type="button" className="command primary" onClick={onNext}>
              {practice.index + 1 === total ? 'Finish' : 'Next'}
              <ChevronRight size={16} />
            </button>
          </>
        ) : practice.status === 'wrong' || practice.status === 'partial' ? (
          <>
            <button type="button" className="command" onClick={onReveal}>
              <Eye size={16} />
              Show answer
            </button>
            <button type="button" className="command primary" onClick={onRetry}>
              <RotateCcw size={16} />
              Try again
            </button>
          </>
        ) : (
          <>
            <button type="button" className="command" onClick={onHint} disabled={practice.hint || !canTry}>
              <Lightbulb size={16} />
              Hint
            </button>
            <button type="button" className="command" onClick={onReveal} disabled={!canTry}>
              <Eye size={16} />
              Show answer
            </button>
          </>
        )}
      </div>
    </section>
  );
}
