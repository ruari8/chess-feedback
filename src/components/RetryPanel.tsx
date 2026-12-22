import type { ReactNode } from 'react';
import { Eye, Lightbulb, RotateCcw } from 'lucide-react';
import { pieceName } from '../chess/board';
import { lineLabels, moveLabel, pvToSan, sideToMove, type ReviewMove } from '../chess/review';
import type { Retry } from '../training/useRetry';

/** The words and buttons beside the board while replaying one of your mistakes. */
export function RetryPanel({ move, retry, context, why, next }: { move: ReviewMove; retry: Retry; context?: ReactNode; /** What was wrong with the move from the game. */ why?: string; next: ReactNode }) {
  const finished = retry.status === 'solved' || retry.status === 'shown';
  const { chance } = retry;
  const side = sideToMove(move.before) === 'w' ? 'White' : 'Black';

  return (
    <div className="coach" aria-live="polite">
      {retry.status === 'wrong' || retry.status === 'solved' ? (
        <h2 className={retry.status === 'solved' ? (chance ? 'brilliant' : 'gold') : 'hot'}>{retry.verdict?.headline}</h2>
      ) : retry.status === 'shown' ? (
        <h2>It was {chance?.san ?? move.bestSan}</h2>
      ) : (
        <h2>{chance ? 'Find the brilliant move' : 'Find a better move'}</h2>
      )}

      {retry.status === 'solving' || retry.status === 'checking' ? (
        <>
          <p>
            You played <b>{moveLabel(move.before, move.san)}</b> here as {side}. {chance ? 'Something could have been given up, and it works.' : 'What should you have done?'}
          </p>
          {context}
          {retry.hints >= 1 ? <p className="coach-hint">{chance ? `Give up a ${pieceName(retry.offered ?? 'n')}.` : hintText(retry.hintHeadline, move)}</p> : null}
        </>
      ) : (
        <p>{retry.status === 'shown' ? retry.reason : retry.verdict?.text}</p>
      )}
      {finished ? <p className="line-text">{lineLabels(move.before, pvToSan(move.before, chance?.pv ?? move.bestPv, 6)).join(' ')}</p> : null}
      {finished && why ? (
        <p>
          In the game you played <b>{moveLabel(move.before, move.san)}</b>. {why}
        </p>
      ) : null}

      <div className="actions">
        {finished ? (
          next
        ) : retry.status === 'wrong' ? (
          <>
            <button type="button" className="button primary" onClick={retry.again} autoFocus>
              <RotateCcw size={17} aria-hidden="true" />
              Try again
            </button>
            <button type="button" className="button" onClick={retry.show}>
              <Eye size={17} aria-hidden="true" />
              Show me
            </button>
          </>
        ) : (
          <>
            <button type="button" className="button" onClick={retry.hint} disabled={retry.hints >= 2 || retry.status === 'checking'}>
              <Lightbulb size={17} aria-hidden="true" />
              {retry.hints === 0 ? 'Hint' : 'Which piece?'}
            </button>
            <button type="button" className="button quiet" onClick={retry.show}>
              Show me
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/** Points at the idea without naming the move. */
function hintText(headline: string, move: ReviewMove): string {
  if (move.bestSan.endsWith('#')) return "There's checkmate on the board.";
  if (/\b(check)?mate\b/i.test(headline)) return 'Look for mate.';
  if (/fork/i.test(headline)) return 'One move can attack two things.';
  if (/pin|skewer/i.test(headline)) return 'Look along the open lines. Two pieces are lined up.';
  if (/discovered|double check/i.test(headline)) return "One of your pieces is in the way of another.";
  if (/trapped/i.test(headline)) return "One of their pieces is short of squares.";
  if (/win/i.test(headline) || move.bestSan.includes('x')) return 'Check every capture.';
  if (move.bestSan.includes('+')) return 'Start with the checks.';
  return 'What is under attack right now? Deal with that first.';
}
