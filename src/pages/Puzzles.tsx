import { useMemo } from 'react';
import { Link } from '../app/Link';
import { useNow } from '../components/useNow';
import { reviewedGames, weakThemes } from '../data/insights';
import { library } from '../data/library';
import { useStore } from '../data/store';
import { cardStore, dueCards } from '../training/cards';
import { puzzleStore, themeStats } from '../training/puzzles';
import { themes } from '../training/themes';
import './train.css';

export default function Puzzles() {
  const now = useNow();
  const { games, digests } = useStore(library, (state) => state);
  const cards = useStore(cardStore, (state) => state.cards);
  const { rating, attempts, clockBest, set } = useStore(puzzleStore, (state) => state);
  const due = useMemo(() => dueCards(cards, now).length, [cards, now]);
  const stats = useMemo(() => new Map(themeStats(attempts).map((stat) => [stat.key, stat])), [attempts]);
  const weak = useMemo(() => weakThemes(reviewedGames(games, digests, 40).map(({ digest }) => digest), attempts, 3), [games, digests, attempts]);
  const ordered = useMemo(() => [...themes].sort((a, b) => rank(weak, a.key) - rank(weak, b.key)), [weak]);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Puzzles</h1>
          <p className="muted">Look at every check, then every capture, then every threat. Don't touch a piece until you've seen their best reply.</p>
        </div>
      </header>

      <ul className="modes">
        <li className="lead">
          <Link to="/mistakes">
            <h2>Your mistakes</h2>
            <p>Positions from your own games, brought back until you get them right.</p>
            <strong className="numeric">{due > 0 ? `${due} due` : 'Nothing due'}</strong>
          </Link>
        </li>
        <li>
          <Link to="/puzzles/mix">
            <h2>Mixed</h2>
            <p>At your level, leaning on what your games show you miss.</p>
            <strong className="numeric">Rated {rating}</strong>
          </Link>
        </li>
        <li>
          <Link to="/puzzles/clock">
            <h2>Shot clock</h2>
            <p>24 seconds each, three misses. For your blitz.</p>
            <strong className="numeric">{clockBest > 0 ? `Best ${clockBest}` : 'No score yet'}</strong>
          </Link>
        </li>
        <li>
          <Link to="/puzzles/set">
            <h2>The set</h2>
            <p>The same 30, repeated until they're automatic.</p>
            <strong className="numeric">{set ? `Pass ${set.passes.length + 1}${set.index > 0 ? `, ${set.index} of ${set.puzzles.length}` : ''}` : 'Not started'}</strong>
          </Link>
        </li>
      </ul>

      <h2 className="themes-title">Learn a pattern</h2>
      <ul className="themes">
        {ordered.map((theme) => {
          const stat = stats.get(theme.key);
          return (
            <li key={theme.key}>
              <Link to={`/puzzles/theme/${theme.key}`}>
                <h3>
                  {theme.name}
                  {weak.includes(theme.key) ? <em>You need this one</em> : null}
                </h3>
                <p className="muted">{theme.what}</p>
                <span className="theme-stat numeric small">
                  {stat ? `${Math.round(stat.accuracy * 100)}% of your last ${stat.attempts}` : 'Not tried yet'}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const rank = (weak: string[], key: string) => (weak.includes(key) ? weak.indexOf(key) : weak.length);
