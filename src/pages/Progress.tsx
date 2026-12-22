import { useMemo } from 'react';
import { Link } from '../app/Link';
import { errorTags } from '../chess/coach';
import { TrendChart, type TrendPoint } from '../components/TrendChart';
import type { Tally } from '../data/digest';
import { ratingOf, type Game } from '../data/game';
import { errorBreakdown, openingStats, phaseBreakdown, reviewedGames, speedBreakdown } from '../data/insights';
import { library } from '../data/library';
import { reviewer, reviewLater } from '../data/reviewer';
import { useStore } from '../data/store';
import { drillPath } from '../training/themes';
import './progress.css';

const smoothing = 5;

export default function Progress() {
  const { games, digests } = useStore(library, (state) => state);
  const reviewing = useStore(reviewer, (state) => state.activeId !== null);

  const reviewed = useMemo(() => reviewedGames(games, digests), [games, digests]);
  const trends = useMemo(() => {
    const ratings = (['rapid', 'blitz', 'bullet'] as const).map((name) => ({ title: `${name[0].toUpperCase()}${name.slice(1)} rating`, points: ratingPoints(games, name) }));
    return ratings.filter((trend) => trend.points.length >= 5);
  }, [games]);
  const accuracy = useMemo(() => accuracyPoints(reviewed), [reviewed]);
  const recent = useMemo(() => reviewed.slice(0, 40).map(({ digest }) => digest), [reviewed]);
  const errors = useMemo(() => errorBreakdown(recent).sort((a, b) => b.count - a.count), [recent]);
  const openings = useMemo(() => openingStats(games).filter((stat) => stat.games >= 3).slice(0, 14), [games]);
  const unreviewed = useMemo(() => games.filter((game) => !digests[game.id] && game.you).slice(0, 40).map((game) => game.id), [games, digests]);
  const worst = Math.max(1, ...errors.map((stat) => stat.count));

  if (games.length === 0) {
    return (
      <div className="page">
        <h1>Progress</h1>
        <p className="muted">Once your games are loaded, this shows where your rating is going and what's holding it back.</p>
      </div>
    );
  }

  return (
    <div className="page progress">
      <header className="page-head">
        <div>
          <h1>Progress</h1>
          <p className="muted">
            {reviewed.length === 0 ? 'Ratings and openings come from all your games. Review some to see your mistakes broken down.' : `Mistakes come from your last ${recent.length} reviewed games.`}
          </p>
        </div>
        {unreviewed.length > 0 ? (
          <button type="button" className="button" disabled={reviewing} onClick={() => reviewLater(unreviewed)}>
            {reviewing ? 'Reviewing…' : `Review ${unreviewed.length} more`}
          </button>
        ) : null}
      </header>

      <div className="trends">
        {trends.map((trend) => (
          <TrendChart key={trend.title} {...trend} />
        ))}
        {accuracy.length >= 5 ? <TrendChart title={`Accuracy, ${smoothing}-game average`} points={accuracy} format={(value) => `${value.toFixed(1)}%`} /> : null}
      </div>

      {errors.length > 0 ? (
        <>
          <section>
            <h2>How you go wrong</h2>
            <p className="muted">Every mistake, blunder and missed chance, grouped by cause.</p>
            <ul className="causes">
              {errors.map((stat) => {
                const { label } = errorTags[stat.tag];
                return (
                  <li key={stat.tag}>
                    <span>{label}</span>
                    <span className="bar"><span style={{ width: `${(stat.count / worst) * 100}%` }} /></span>
                    <b className="numeric">{stat.count}</b>
                    {stat.theme ? <Link to={drillPath(stat.theme)} className="text-link small">Drill it</Link> : null}
                  </li>
                );
              })}
            </ul>
          </section>

          <div className="rates">
            <Rates title="By time spent on the move" note="Share of your moves that were errors. Harder positions take longer, so expect some climb." rows={speedBreakdown(recent)} />
            <Rates
              title="By stage of the game"
              note="Share of your moves that were errors."
              rows={phaseBreakdown(recent).map(({ phase, ...tally }) => ({ label: phase[0].toUpperCase() + phase.slice(1), ...tally }))}
            />
          </div>
        </>
      ) : null}

      {openings.length > 0 ? (
        <section>
          <h2>Openings</h2>
          <table className="openings numeric">
            <thead>
              <tr>
                <th scope="col">Opening</th>
                <th scope="col">As</th>
                <th scope="col">Games</th>
                <th scope="col">Won</th>
                <th scope="col">Drawn</th>
                <th scope="col">Lost</th>
                <th scope="col">Score</th>
              </tr>
            </thead>
            <tbody>
              {openings.map((stat) => (
                <tr key={`${stat.color}${stat.name}`}>
                  <th scope="row">
                    <Link to={`/games?opening=${encodeURIComponent(stat.name)}&color=${stat.color}`}>{stat.name}</Link>
                  </th>
                  <td>{stat.color === 'w' ? 'White' : 'Black'}</td>
                  <td>{stat.games}</td>
                  <td>{stat.wins}</td>
                  <td>{stat.draws}</td>
                  <td>{stat.losses}</td>
                  <td className={stat.score < 0.45 ? 'poor' : ''}>{Math.round(stat.score * 100)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}
    </div>
  );
}

function Rates({ title, note, rows }: { title: string; note: string; rows: Array<{ label: string } & Tally> }) {
  const shown = rows.filter((row) => row.moves > 0);
  const top = Math.max(0.01, ...shown.map((row) => row.errors / row.moves));
  if (shown.length === 0) return null;
  return (
    <section>
      <h2>{title}</h2>
      <p className="muted">{note}</p>
      <ul className="causes rate">
        {shown.map((row) => (
          <li key={row.label} title={`${row.errors} errors in ${row.moves} moves`}>
            <span>{row.label}</span>
            <span className="bar"><span style={{ width: `${(row.errors / row.moves / top) * 100}%` }} /></span>
            <b className="numeric">{((row.errors / row.moves) * 100).toFixed(0)}%</b>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ratingPoints(games: Game[], timeClass: string): TrendPoint[] {
  return games
    .filter((game) => game.timeClass === timeClass && game.you && ratingOf(game, 'you'))
    .map((game) => ({ value: ratingOf(game, 'you')!, label: shortDate(game.endTime) }))
    .reverse();
}

function accuracyPoints(reviewed: ReturnType<typeof reviewedGames>): TrendPoint[] {
  const ordered = [...reviewed].reverse();
  return ordered.slice(smoothing - 1).map(({ game }, index) => {
    const window = ordered.slice(index, index + smoothing);
    return { value: window.reduce((sum, { digest }) => sum + digest.accuracy[digest.you!], 0) / smoothing, label: shortDate(game.endTime) };
  });
}

const shortDate = (time: number) => new Date(time).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
