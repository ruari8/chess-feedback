import type { ReactNode } from 'react';
import { ChevronRight, Eye, Lightbulb, RotateCcw } from 'lucide-react';
import { explainMove } from '../chess/coach';
import { lineLabels, type ReviewMove } from '../chess/review';
import type { Puzzle } from '../training/puzzles';
import { themes } from '../training/themes';
import { usePuzzle, type PuzzleEvents } from '../training/usePuzzle';
import { Board } from './Board';
import { ShotClock } from './ShotClock';
import { useKeys } from './useKeys';
import './workspace.css';

const ideaThemes = new Set(['mateIn1', 'mateIn2', 'mateIn3']);

/** Board and coach for one tactics puzzle. */
export function Solver({
  puzzle,
  header,
  aside,
  seconds,
  onResult,
  onFinish,
  onNext,
}: PuzzleEvents & {
  puzzle: Puzzle;
  header: ReactNode;
  /** Extra help shown while solving. */
  aside?: ReactNode;
  /** Shot clock: one try, this many seconds, then straight on. */
  seconds?: number;
  onNext: () => void;
}) {
  const timed = seconds !== undefined;
  const run = usePuzzle(puzzle, { strict: timed, onResult, onFinish });
  const finished = run.status === 'solved' || run.status === 'shown';
  const side = run.side === 'w' ? 'White' : 'Black';

  useKeys({
    Enter: () => (finished ? onNext() : run.status === 'wrong' && run.again()),
    ' ': () => finished && onNext(),
    h: () => !timed && run.status === 'solving' && run.hints < 2 && run.hint(),
  });

  return (
    <div className="workspace">
      <section className="stage solo" aria-label="Board">
        <div className="stage-board solo">
          <Board
            fen={run.fen}
            orientation={run.side}
            lastMove={run.lastMove}
            arrows={run.arrows}
            hint={run.hintSquare}
            badge={
              run.status === 'solved' && run.lastMove
                ? { square: run.lastMove.slice(2, 4), classification: 'best' }
                : run.status === 'wrong' && run.lastMove
                  ? { square: run.lastMove.slice(2, 4), classification: 'mistake' }
                  : null
            }
            movable={run.status === 'solving' ? run.side : null}
            onMove={run.play}
          />
        </div>
      </section>

      <aside className="panel" aria-label="Puzzle">
        {header}
        {timed ? <ShotClock key={puzzle[0]} seconds={seconds} running={run.status === 'solving'} onExpire={run.show} /> : null}

        <div className="coach" aria-live="polite">
          <h2 className={run.status === 'solved' ? 'gold' : run.status === 'wrong' ? 'hot' : ''}>
            {run.status === 'solved' ? 'Solved' : run.status === 'wrong' ? 'Not this one' : run.status === 'shown' ? `It was ${run.solution[run.step]?.san}` : `${side} to move`}
          </h2>

          {finished ? (
            <>
              <p>{solutionText(run.solution, puzzle)}</p>
              <p className="line-text">{lineLabels(run.solution[0].fen, run.solution.slice(1).map((step) => step.san)).join(' ')}</p>
              <p className="small muted">
                {puzzle[4].map((index) => themes[index].name).join(', ')}. Rated {puzzle[3]}.
              </p>
            </>
          ) : run.status === 'wrong' ? (
            <p>{run.why?.text ?? 'Checking what goes wrong…'}</p>
          ) : (
            <p className="muted">{run.step > 1 ? 'Right. Keep going.' : timed ? 'Find the best move.' : 'Find the best move. Checks, captures, threats, in that order.'}</p>
          )}
          {!finished && run.hints >= 1 ? <p className="coach-hint">{puzzleHint(puzzle)}</p> : null}

          {timed ? null : (
            <div className="actions">
              {finished ? (
                <button type="button" className="button primary" onClick={onNext}>
                  Next puzzle
                  <ChevronRight size={18} aria-hidden="true" />
                </button>
              ) : run.status === 'wrong' ? (
                <>
                  <button type="button" className="button primary" onClick={run.again}>
                    <RotateCcw size={17} aria-hidden="true" />
                    Try again
                  </button>
                  <button type="button" className="button" onClick={run.show}>
                    <Eye size={17} aria-hidden="true" />
                    Show me
                  </button>
                </>
              ) : (
                <>
                  <button type="button" className="button" onClick={run.hint} disabled={run.hints >= 2 || run.status !== 'solving'}>
                    <Lightbulb size={17} aria-hidden="true" />
                    {run.hints === 0 ? 'Hint' : 'Which piece?'}
                  </button>
                  <button type="button" className="button quiet" onClick={run.show} disabled={run.status !== 'solving'}>
                    Show me
                  </button>
                </>
              )}
            </div>
          )}
        </div>
        {!finished ? aside : null}
      </aside>
    </div>
  );
}

/** Says why the first move of the solution works. */
function solutionText(solution: ReturnType<typeof usePuzzle>['solution'], puzzle: Puzzle): string {
  const [setup, key] = solution;
  const move: ReviewMove = {
    ply: 1,
    color: key.color,
    san: key.san,
    uci: key.uci,
    before: setup.fen,
    after: key.fen,
    bestUci: key.uci,
    bestSan: key.san,
    bestPv: solution.slice(1).map((step) => step.uci),
    replyPv: solution.slice(2).map((step) => step.uci),
    evalBefore: null,
    evalAfter: null,
    winBefore: 50,
    winAfter: 50,
    classification: 'best',
  };
  const mates = solution.at(-1)!.san.endsWith('#');
  const count = Math.floor(solution.length / 2);
  const idea = explainMove(move, key.color).body[0];
  if (mates && count > 1) return `${key.san} forces mate in ${count}. ${solution.at(-1)!.san} finishes it.`;
  if (idea.startsWith("The engine's")) return themes[puzzle[4][0]].what;
  return idea;
}

function puzzleHint(puzzle: Puzzle): string {
  const list = puzzle[4].map((index) => themes[index]);
  const theme = list.find(({ key }) => ideaThemes.has(key)) ?? list[0];
  return ideaThemes.has(theme.key) ? "There's a forced mate here. Start with the checks." : `Think ${theme.name.toLowerCase()}. ${theme.spot[0]}`;
}
