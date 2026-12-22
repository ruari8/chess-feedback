import { useMemo, useState, type FormEvent } from 'react';
import { Check, Flame } from 'lucide-react';
import { Link } from '../app/Link';
import { navigate } from '../app/router';
import { importGame, library, setUsername, syncGames } from '../data/library';
import { endingText, opponentOf, outcomeOf, type Game } from '../data/game';
import { findings, neededForFindings, reviewedGames, weakThemes } from '../data/insights';
import { reviewer, reviewLater } from '../data/reviewer';
import { useStore } from '../data/store';
import { cardStore, dueCards } from '../training/cards';
import { dateKey, emptyDay, planStore, streak, trainingBoard, workloads } from '../training/plan';
import { puzzleStore } from '../training/puzzles';
import { themeName } from '../training/themes';
import { useNow } from '../components/useNow';
import './today.css';

export function Today() {
  const username = useStore(library, (state) => state.username);
  const hasGames = useStore(library, (state) => state.games.length > 0);
  const failed = useStore(library, (state) => state.syncError !== null);
  // A mistyped name on the first visit stays on the form, where it can be fixed.
  return hasGames || (username && !failed) ? <Dashboard /> : <Welcome />;
}

function Welcome() {
  const { username, syncError } = useStore(library, (state) => state);
  const [name, setName] = useState(username);
  const [pgn, setPgn] = useState('');
  const [error, setError] = useState('');

  function connect(event: FormEvent) {
    event.preventDefault();
    setError('');
    if (!name.trim()) return setError('Enter your Chess.com username.');
    setUsername(name);
    void syncGames({ force: true });
  }

  function openPgn(event: FormEvent) {
    event.preventDefault();
    importGame(pgn)
      .then((id) => navigate(`/game/${encodeURIComponent(id)}`))
      .catch((caught: Error) => setError(caught.message));
  }

  return (
    <div className="page welcome">
      <h1>Your games already know what to work on.</h1>
      <p className="muted">
        Every game gets a full engine review with the mistakes explained. Those mistakes come back as puzzles until you stop making them.
      </p>
      <form onSubmit={connect}>
        <label className="field">
          Chess.com username
          <input value={name} onChange={(event) => setName(event.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} autoFocus />
        </label>
        <button className="button primary">Get my games</button>
      </form>
      {error || syncError ? <p className="error" role="alert">{error || syncError}</p> : null}
      <details>
        <summary>Or review a single game</summary>
        <form onSubmit={openPgn}>
          <label className="field">
            PGN
            <textarea rows={6} value={pgn} onChange={(event) => setPgn(event.target.value)} spellCheck={false} />
          </label>
          <button className="button">Review this game</button>
        </form>
      </details>
    </div>
  );
}

function Dashboard() {
  const now = useNow();
  const { games, digests, syncing, syncError, ratings } = useStore(library, (state) => state);
  const cards = useStore(cardStore, (state) => state.cards);
  const { days, workload } = useStore(planStore, (state) => state);
  const attempts = useStore(puzzleStore, (state) => state.attempts);
  const reviewing = useStore(reviewer, (state) => state.activeId !== null);

  const today = days[dateKey(now)] ?? emptyDay(dateKey(now));
  const { goals } = workloads[workload];
  const due = useMemo(() => dueCards(cards, now).length, [cards, now]);
  const run = streak(days, now);
  const found = useMemo(() => findings(games, digests), [games, digests]);
  const recent = useMemo(() => reviewedGames(games, digests, 40), [games, digests]);
  const weak = useMemo(() => weakThemes(recent.map(({ digest }) => digest), attempts, 2), [recent, attempts]);
  const nextGame = useMemo(() => gameToReview(games, days), [games, days]);
  const unreviewed = useMemo(() => games.slice(0, 20).filter((game) => !digests[game.id]).map((game) => game.id), [games, digests]);

  const canReview = recent.length < 10 && unreviewed.length > 0;

  const mistakesGoal = Math.min(goals.mistakes, today.mistakes + due);
  const tasks = [
    {
      name: nextGame ? `Review your ${gameLabel(nextGame)}` : 'Review a game',
      detail: nextGame ? "Go through the moves that decided it. It counts once you've looked at three." : 'Play one first, then come back. New games show up here on their own.',
      done: today.reviews.length,
      goal: goals.reviews,
      to: nextGame ? `/game/${encodeURIComponent(nextGame.id)}` : '/games',
      action: 'Review',
    },
    {
      name: mistakesGoal > 0 ? `Fix ${mistakesGoal} of your own mistakes` : 'Fix your own mistakes',
      detail:
        mistakesGoal > 0
          ? 'Positions from your games where you went wrong. Find the better move.'
          : recent.length > 0
            ? 'Nothing due today. Reviewed games add new ones.'
            : 'Review some games and the mistakes will turn up here.',
      done: today.mistakes,
      goal: mistakesGoal,
      to: '/mistakes',
      action: 'Start',
    },
    {
      name: `Solve ${goals.puzzles} puzzles`,
      detail: weak.length > 0 ? `Weighted towards ${weak.map((key) => themeName(key).toLowerCase()).join(' and ')}, where your games need it.` : 'A mix at your level.',
      done: today.puzzles,
      goal: goals.puzzles,
      to: '/puzzles/mix',
      action: 'Start',
    },
  ];
  const left = tasks.filter((task) => task.goal > 0 && task.done < task.goal).length;

  return (
    <div className="page today">
      <header className="page-head">
        <div>
          <h1>{left === 0 ? "That's today done." : left === 3 ? 'Three to go.' : left === 2 ? 'Two to go.' : 'One to go.'}</h1>
          <p className="muted">
            {left === 0
              ? 'Extra reps are still open. Otherwise go and play, and use it.'
              : mistakesGoal > 0
                ? "A game, your own mistakes, and tactics. Do all three and today's square lights up in full."
                : 'A game and some tactics. Your own mistakes join in when there are some due.'}
          </p>
        </div>
        <Ratings ratings={ratings} />
      </header>

      <div className="today-grid">
        <ol className="plan">
          {tasks.map((task) => {
            const done = task.goal > 0 && task.done >= task.goal;
            return (
              <li key={task.name} className={done ? 'done' : ''}>
                <div>
                  <h2>{task.name}</h2>
                  <p className="muted">{task.detail}</p>
                  {task.goal > 1 ? (
                    <div className="plan-progress">
                      <span className="meter" role="img" aria-label={`${Math.min(task.done, task.goal)} of ${task.goal} done`}>
                        <span style={{ width: `${Math.min(1, task.done / task.goal) * 100}%` }} />
                      </span>
                      <span className="numeric small muted">
                        {Math.min(task.done, task.goal)}/{task.goal}
                      </span>
                    </div>
                  ) : null}
                </div>
                {done ? (
                  <Link to={task.to} className="plan-done" aria-label={`${task.name}: done. Do more`}>
                    <Check size={26} strokeWidth={3} aria-hidden="true" />
                  </Link>
                ) : task.goal > 0 ? (
                  <Link to={task.to} className={`button ${task === tasks.find((item) => item.goal > 0 && item.done < item.goal) ? 'primary' : ''}`}>
                    {task.action}
                  </Link>
                ) : null}
              </li>
            );
          })}
        </ol>

        <TrainingBoard now={now} run={run} />
      </div>

      <section className="costs">
        <h2>What's costing you games</h2>
        {found.length > 0 ? (
          <ul>
            {found.map((finding) => (
              <li key={finding.id}>
                <h3>{finding.title}</h3>
                <p className="muted">{finding.detail}</p>
                {finding.action ? (
                  <Link to={finding.action.to} className="text-link">
                    {finding.action.label}
                  </Link>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        {canReview ? (
          <div className="costs-empty">
            <p>
              {recent.length === 0
                ? 'Review your last 20 games in one go. It finds your repeat mistakes and turns them into puzzles.'
                : found.length === 0
                  ? recent.length < neededForFindings
                    ? `Your repeat mistakes show up here after ${neededForFindings} reviewed games. You have ${recent.length}.`
                    : `No habit stands out in ${recent.length} reviewed games yet. More games make this sharper.`
                  : `Based on ${recent.length} reviewed ${recent.length === 1 ? 'game' : 'games'} so far. More games make this sharper.`}
            </p>
            <button type="button" className="button" disabled={reviewing} onClick={() => reviewLater(unreviewed)}>
              {reviewing ? 'Reviewing…' : `Review ${unreviewed.length} ${unreviewed.length === 1 ? 'game' : 'games'}`}
            </button>
          </div>
        ) : found.length === 0 && (games.length > 0 || (!syncing && !syncError)) ? (
          <p className="muted">
            {games.length === 0
              ? 'No games on this account yet. Play some on Chess.com and they show up here on their own.'
              : recent.length < neededForFindings
                ? 'Play a few more games and review them. Your repeat mistakes show up here.'
                : `Nothing keeps going wrong in your last ${recent.length} reviewed games.`}
          </p>
        ) : null}
        {syncing && games.length === 0 ? <p className="muted">Getting your games from Chess.com…</p> : null}
        {syncError ? <p className="error" role="alert">{syncError}</p> : null}
      </section>
    </div>
  );
}

function Ratings({ ratings }: { ratings: Record<string, number | undefined> }) {
  const shown = (['rapid', 'blitz', 'bullet'] as const).filter((name) => ratings[name]);
  if (shown.length === 0) return null;
  return (
    <dl className="ratings">
      {shown.map((name) => (
        <div key={name}>
          <dt>{name[0].toUpperCase() + name.slice(1)}</dt>
          <dd className="numeric">{ratings[name]}</dd>
        </div>
      ))}
    </dl>
  );
}

function TrainingBoard({ now, run }: { now: number; run: number }) {
  const days = useStore(planStore, (state) => state.days);
  const { number, squares } = useMemo(() => trainingBoard(days, now), [days, now]);
  const filled = squares.filter((square) => square.level === 3).length;

  return (
    <section className="habit" aria-label="Training board">
      <div className="habit-board">
        {squares.map((day, index) => {
          // Day one is a1, and each week-and-a-day climbs a rank.
          const row = 7 - Math.floor(index / 8);
          const column = index % 8;
          return (
            <span
              key={day.date}
              className={`habit-day level-${day.level} ${day.state} ${(row + column) % 2 ? 'dark' : 'light'}`}
              style={{ gridRow: row + 1, gridColumn: column + 1 }}
              title={`${new Date(day.time).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}: ${day.state === 'future' ? 'to come' : `${day.level} of 3 done`}`}
            />
          );
        })}
      </div>
      <div className="habit-text">
        <p className="habit-run">
          <Flame size={22} aria-hidden="true" />
          {run === 0 ? 'Start a run today' : `${run} ${run === 1 ? 'day' : 'days'} in a row`}
        </p>
        <p className="muted small">
          {number > 1 ? `Board ${number}. ` : ''}
          One square a day, 64 to fill. {filled > 0 ? `${filled} full so far.` : 'Full colour means all three done.'}
        </p>
      </div>
    </section>
  );
}

/** The newest game you haven't gone through, preferring a loss from the last few. */
function gameToReview(games: Game[], days: Record<string, { reviews: string[] }>): Game | null {
  const seen = new Set(Object.values(days).flatMap((day) => day.reviews));
  const fresh = games.slice(0, 15).filter((game) => !seen.has(game.id));
  return fresh.slice(0, 5).find((game) => outcomeOf(game) === 'loss') ?? fresh[0] ?? null;
}

function gameLabel(game: Game): string {
  const outcome = outcomeOf(game);
  if (outcome === 'unknown') return `game, ${game.white} against ${game.black}`;
  const how = endingText(game);
  const preposition = outcome === 'win' ? 'over' : outcome === 'loss' ? 'to' : 'with';
  return `${outcome} ${preposition} ${opponentOf(game)}${how && outcome !== 'draw' ? ` ${how}` : ''}`;
}
