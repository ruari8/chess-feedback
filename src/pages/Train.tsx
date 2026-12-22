import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from '../app/Link';
import { reviewedGames, weakThemes } from '../data/insights';
import { library } from '../data/library';
import { useNow } from '../components/useNow';
import { useStore } from '../data/store';
import { addFailedPuzzle } from '../training/cards';
import { dateKey, planStore, recordWork, workloads } from '../training/plan';
import { newPuzzleSet, pickPuzzles, puzzleStore, recordAttempt, recordClockRun, recordSetResult, type Puzzle } from '../training/puzzles';
import { themeByKey } from '../training/themes';
import type { PuzzleEnd } from '../training/usePuzzle';
import { Solver } from '../components/Solver';
import './train.css';

type Mode = 'mix' | 'theme' | 'clock' | 'set';
const shotClockSeconds = 24;
const allowedMisses = 3;

export default function Train({ mode, theme }: { mode: Mode; theme?: string }) {
  if (mode === 'clock') return <ClockRun />;
  if (mode === 'set') return <SetRun />;
  return <OpenRun theme={mode === 'theme' ? theme : undefined} />;
}

/** The themes your games say you need, for weighting what comes up. */
function useWeakThemes(): string[] {
  const { games, digests } = useStore(library, (state) => state);
  return useMemo(() => weakThemes(reviewedGames(games, digests, 40).map(({ digest }) => digest), puzzleStore.get().attempts), [games, digests]);
}

/** Keeps a few puzzles ready, so the next one appears instantly. */
function usePuzzleQueue(rating: () => number, theme: string | undefined, focus: string[]) {
  const [current, setCurrent] = useState<Puzzle | null>(null);
  const [error, setError] = useState('');
  const queue = useRef<Puzzle[]>([]);
  const shown = useRef(new Set<string>());
  const loading = useRef<Promise<void> | null>(null);
  const run = useRef(0);
  const latest = useRef({ rating, focus });
  useEffect(() => {
    latest.current = { rating, focus };
  });

  const load = useCallback(async () => {
    const started = run.current;
    try {
      const picked = await pickPuzzles({
        rating: latest.current.rating(),
        count: 5,
        theme,
        focus: latest.current.focus,
        exclude: [...shown.current, ...queue.current.map((puzzle) => puzzle[0])],
      });
      if (run.current !== started) return;
      queue.current.push(...picked);
      setError('');
    } catch (caught) {
      if (run.current === started) setError(caught instanceof Error ? caught.message : 'The puzzles could not be loaded.');
    }
  }, [theme]);
  /** Joins a load already on its way rather than starting another. */
  const fill = useCallback(() => {
    if (!loading.current) {
      const pending = load().finally(() => {
        if (loading.current === pending) loading.current = null;
      });
      loading.current = pending;
    }
    return loading.current;
  }, [load]);

  const next = useCallback(async () => {
    if (queue.current.length === 0) await fill();
    if (queue.current.length === 0) {
      // Either the connection failed, or every puzzle of this kind has been shown.
      shown.current.clear();
      await fill();
    }
    const puzzle = queue.current.shift();
    if (!puzzle) return setCurrent(null);
    shown.current.add(puzzle[0]);
    setCurrent(puzzle);
    if (queue.current.length < 2) void fill();
  }, [fill]);

  const begun = useRef(false);
  const start = useCallback(() => {
    if (begun.current) return;
    begun.current = true;
    void next();
  }, [next]);

  /** Throws away what was lined up, which may be at another level, and starts from the rating as it is now. */
  const restart = useCallback(() => {
    run.current += 1;
    loading.current = null;
    queue.current = [];
    setCurrent(null);
    void next();
  }, [next]);

  return { current, error, next, start, restart };
}

function OpenRun({ theme }: { theme?: string }) {
  const rating = useStore(puzzleStore, (state) => state.rating);
  const [results, setResults] = useState<boolean[]>([]);
  const [change, setChange] = useState(0);
  const focus = useWeakThemes();
  const lesson = themeByKey(theme);
  // Known themes are easier to spot, but they're also where the basics get built, so start below the mixed level.
  const { current, error, next, start } = usePuzzleQueue(() => puzzleStore.get().rating - (theme ? 100 : 0), theme, focus);
  useEffect(start, [start]);

  function onResult(correct: boolean, ms: number) {
    if (!current) return;
    const before = puzzleStore.get().rating;
    recordAttempt(current, correct, ms, theme ? 'theme' : 'mix');
    if (!correct) addFailedPuzzle(current);
    setChange(puzzleStore.get().rating - before);
    setResults([...results, correct]);
  }

  if (!current) return <Waiting error={error} onRetry={() => void next()} />;
  return (
    <Solver
      puzzle={current}
      onResult={onResult}
      onFinish={() => recordWork({ puzzles: 1 })}
      onNext={() => void next()}
      header={
        <header className="panel-head train-head">
          <h1>{lesson?.name ?? 'Mixed puzzles'}</h1>
          {theme ? null : (
            <p className="train-rating numeric" title="Your puzzle rating">
              {rating}
              {results.length > 0 && change !== 0 ? <span className={change > 0 ? 'up' : 'down'}>{change > 0 ? `+${change}` : change}</span> : null}
            </p>
          )}
          <Results results={results} />
          <TodayCount />
        </header>
      }
      aside={
        lesson ? (
          <section className="spot">
            <h3>What to look for</h3>
            <ul>
              {lesson.spot.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </section>
        ) : undefined
      }
    />
  );
}

function ClockRun() {
  const best = useStore(puzzleStore, (state) => state.clockBest);
  const [phase, setPhase] = useState<'ready' | 'running' | 'over'>('ready');
  const [results, setResults] = useState<boolean[]>([]);
  const [record, setRecord] = useState(false);
  const score = results.filter(Boolean).length;
  const scoreRef = useRef(0);
  const focus = useWeakThemes();
  const { current, error, next, restart } = usePuzzleQueue(() => puzzleStore.get().rating - 400 + scoreRef.current * 25, undefined, focus);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  function begin() {
    scoreRef.current = 0;
    setResults([]);
    setRecord(false);
    setPhase('running');
    restart();
  }

  function onResult(correct: boolean, ms: number) {
    if (!current) return;
    recordAttempt(current, correct, ms, 'clock');
    if (!correct) addFailedPuzzle(current);
    recordWork({ puzzles: 1 });
    const all = [...results, correct];
    setResults(all);
    scoreRef.current = all.filter(Boolean).length;
    const over = all.length - scoreRef.current >= allowedMisses;
    // Long enough after a miss to take in what the move was.
    timer.current = setTimeout(
      () => {
        if (over) {
          setRecord(recordClockRun(scoreRef.current));
          setPhase('over');
        } else void next();
      },
      correct ? 350 : 1900,
    );
  }

  if (phase === 'ready' || phase === 'over') {
    return (
      <div className="page clock-page">
        <p className="shot-clock numeric" aria-hidden="true">{phase === 'over' ? score : shotClockSeconds}</p>
        <h1>{phase === 'over' ? (record ? 'New best.' : `${score} solved`) : 'Shot clock'}</h1>
        <p className="muted">
          {phase === 'over'
            ? `${results.length - score} missed. They'll be back in your mistakes tomorrow. Your best is ${best}.`
            : `${shotClockSeconds} seconds a puzzle, three misses and you're out. They start easy and get harder. This is what blitz asks of you: see it now, or don't.`}
        </p>
        {phase === 'ready' && best > 0 ? <p>Your best is {best}.</p> : null}
        <div className="actions">
          <button type="button" className="button primary" onClick={begin} autoFocus>
            {phase === 'over' ? 'Go again' : 'Start'}
          </button>
          <Link to="/puzzles" className="button quiet">Back to puzzles</Link>
        </div>
      </div>
    );
  }
  if (!current) return <Waiting error={error} onRetry={() => void next()} />;
  return (
    <Solver
      key="clock"
      puzzle={current}
      seconds={shotClockSeconds}
      onResult={onResult}
      onNext={() => undefined}
      header={
        <header className="panel-head train-head">
          <h1 className="numeric">{score} solved</h1>
          <p className="misses" aria-label={`${results.length - score} of ${allowedMisses} misses used`}>
            {Array.from({ length: allowedMisses }, (_, index) => (
              <span key={index} className={index < results.length - score ? 'used' : ''} />
            ))}
          </p>
        </header>
      }
    />
  );
}

function SetRun() {
  const set = useStore(puzzleStore, (state) => state.set);
  const focus = useWeakThemes();
  const [current, setCurrent] = useState<Puzzle | null>(null);
  const [error, setError] = useState('');
  const [building, setBuilding] = useState(false);

  function build() {
    setBuilding(true);
    setError('');
    newPuzzleSet(focus)
      .catch((caught: Error) => setError(caught.message))
      .finally(() => setBuilding(false));
  }

  function onFinish({ correct, ms }: PuzzleEnd) {
    if (!current) return;
    recordAttempt(current, correct, ms, 'set');
    recordSetResult(correct, ms);
    recordWork({ puzzles: 1 });
  }

  function next() {
    const latest = puzzleStore.get().set;
    // Index 0 means that was the last one and the pass is complete.
    setCurrent(latest && latest.index > 0 ? latest.puzzles[latest.index] : null);
  }

  if (current && set) {
    const at = set.puzzles.findIndex((puzzle) => puzzle[0] === current[0]) + 1;
    return (
      <Solver
        puzzle={current}
        onFinish={onFinish}
        onNext={next}
        header={
          <header className="panel-head train-head">
            <h1>The set</h1>
            <p className="muted numeric">{at} of {set.puzzles.length}</p>
            <span className="meter">
              <span style={{ width: `${(at / set.puzzles.length) * 100}%` }} />
            </span>
          </header>
        }
      />
    );
  }

  return (
    <div className="page set-page">
      <h1>The set</h1>
      <p className="muted">
        The same 30 puzzles, over and over, faster each time. By the fourth or fifth pass you stop calculating and just see them. Those patterns are what you use in real games.
      </p>
      {error ? <p className="error" role="alert">{error}</p> : null}
      {set && set.passes.length > 0 ? (
        <table className="passes numeric">
          <thead>
            <tr>
              <th scope="col">Pass</th>
              <th scope="col">Solved</th>
              <th scope="col">Time a puzzle</th>
            </tr>
          </thead>
          <tbody>
            {set.passes.map((pass, index) => (
              <tr key={pass.at}>
                <td>{index + 1}</td>
                <td>{pass.correct}/{set.puzzles.length}</td>
                <td>{(pass.ms / set.puzzles.length / 1000).toFixed(1)}s</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      <div className="actions">
        {set ? (
          <>
            <button type="button" className="button primary" onClick={() => setCurrent(set.puzzles[set.index])}>
              {set.index > 0 ? `Carry on at ${set.index + 1}` : `Start pass ${set.passes.length + 1}`}
            </button>
            {set.passes.length >= 3 ? (
              <button type="button" className="button" onClick={build} disabled={building}>New set</button>
            ) : null}
          </>
        ) : (
          <button type="button" className="button primary" onClick={build} disabled={building}>
            {building ? 'Choosing puzzles…' : 'Make my set'}
          </button>
        )}
      </div>
    </div>
  );
}

function Results({ results }: { results: boolean[] }) {
  if (results.length === 0) return null;
  return (
    <p className="results" aria-label={`${results.filter(Boolean).length} of ${results.length} solved this session`}>
      {results.slice(-24).map((correct, index) => (
        <span key={index} className={correct ? 'right' : 'wrong'} />
      ))}
    </p>
  );
}

function TodayCount() {
  const { days, workload } = useStore(planStore, (state) => state);
  const done = days[dateKey(useNow())]?.puzzles ?? 0;
  const goal = workloads[workload].goals.puzzles;
  return <p className="small muted numeric">{done >= goal ? `${done} today. Goal done.` : `${done} of ${goal} today`}</p>;
}

function Waiting({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <div className="page">
      {error ? (
        <>
          <p className="error" role="alert">{error}</p>
          <button type="button" className="button" onClick={onRetry}>Try again</button>
        </>
      ) : (
        <p className="muted">Setting up the board…</p>
      )}
    </div>
  );
}
