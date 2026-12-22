import { FastForward, RotateCcw } from 'lucide-react';
import { explainSacrifice, type Explanation } from '../chess/coach';
import { isError, lineLabels, moveLabel, pvToSan, scoreLabel, type ReviewMove } from '../chess/review';
import { classificationNames } from './classificationNames';
import { Glyph } from './Glyph';

/** The coach's take on the move on the board. */
export function MoveCard({
  move,
  explanation,
  waiting,
  yours,
  next,
  onNext,
  onRetry,
  onShowBest,
  onShowReply,
  onHunt,
  onShowChance,
}: {
  move: ReviewMove | undefined;
  explanation: Explanation | null;
  waiting: boolean;
  yours: boolean;
  /** The next move worth stopping at. */
  next: ReviewMove | null;
  onNext: () => void;
  onRetry: () => void;
  onShowBest: () => void;
  onShowReply: () => void;
  /** Look for the sacrifice that was missed here. */
  onHunt: () => void;
  onShowChance: () => void;
}) {
  if (!move || !explanation) {
    return (
      <div className="coach">
        <h2>{waiting ? 'Still working on this move' : 'Starting position'}</h2>
        <p className="muted">{waiting ? 'It will show up here in a second.' : 'Step through with the arrow keys. Up and down jump between key moments.'}</p>
        {next ? <NextButton next={next} onNext={onNext} /> : null}
      </div>
    );
  }

  const error = isError(move);
  const off = error || move.classification === 'inaccuracy';
  const chance = yours ? move.chance : undefined;
  // The card has already named the best move, so there's nothing left to find.
  const told = chance?.uci === move.bestUci && off;
  return (
    <div className="coach" aria-live="polite">
      <p className="coach-move">
        <Glyph classification={move.classification} />
        <b>{moveLabel(move.before, move.san)}</b>
        <span className="muted">{classificationNames[move.classification]}</span>
        <span className="coach-eval numeric">{scoreLabel(move.evalAfter)}</span>
      </p>
      <h2>{explanation.headline}</h2>
      {explanation.body.map((sentence) => (
        <p key={sentence}>{sentence}</p>
      ))}
      {off && move.bestPv.length > 1 ? (
        <button type="button" className="line-button" onClick={onShowBest} title="Play this line on the board">
          {lineLabels(move.before, pvToSan(move.before, move.bestPv, 5)).join(' ')}
        </button>
      ) : null}
      {chance ? (
        <section className="chance">
          <h3>
            <Glyph classification="brilliant" />
            {told ? `${chance.san} would have been brilliant` : 'There was a brilliant move here'}
          </h3>
          <p>{told ? explainSacrifice(move.before, chance.pv, { you: move.color }).join(' ') : 'You could have given something up and got away with it. Can you see how?'}</p>
          <div className="actions">
            {told ? null : (
              <button type="button" className="button" onClick={onHunt}>
                Find it
              </button>
            )}
            <button type="button" className="button quiet" onClick={onShowChance}>
              Show me
            </button>
          </div>
        </section>
      ) : null}
      <div className="actions">
        {error && yours ? (
          <button type="button" className="button" onClick={onRetry}>
            <RotateCcw size={17} aria-hidden="true" />
            Try again
          </button>
        ) : null}
        {error && move.replyPv.length > 0 ? (
          <button type="button" className="button quiet" onClick={onShowReply}>
            See what follows
          </button>
        ) : null}
        <NextButton next={next} onNext={onNext} />
      </div>
    </div>
  );
}

function NextButton({ next, onNext }: { next: ReviewMove | null; onNext: () => void }) {
  if (!next) return null;
  return (
    <button type="button" className="button primary next-moment" onClick={onNext} title="Next key moment (down arrow)">
      Next key moment
      <FastForward size={17} aria-hidden="true" />
    </button>
  );
}
