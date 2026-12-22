import { memo, useMemo, useState, type FormEvent } from 'react';
import { RefreshCw } from 'lucide-react';
import { Link } from '../app/Link';
import { navigate, useSearch } from '../app/router';
import type { Digest } from '../data/digest';
import { endingText, openingFamily, opponentOf, outcomeOf, ratingOf, type Game } from '../data/game';
import { importGame, library, loadOlderMonth, syncGames } from '../data/library';
import { reviewer, reviewLater } from '../data/reviewer';
import { useStore } from '../data/store';
import { Glyph } from '../components/Glyph';
import './games.css';

const pageSize = 40;
const outcomeNames = { win: 'Won', loss: 'Lost', draw: 'Drew', unknown: 'Played' };

export default function Games() {
  const { games, digests, syncing, syncError, history, username } = useStore(library, (state) => state);
  const olderMonths = history[username]?.older ?? [];
  const reviewing = useStore(reviewer, (state) => state.activeId !== null);
  const search = useSearch();
  const opening = search.get('opening');
  const color = search.get('color');
  const [timeClass, setTimeClass] = useState('all');
  const [outcome, setOutcome] = useState('all');
  const [shown, setShown] = useState(pageSize);

  const filtered = useMemo(
    () =>
      games.filter(
        (game) =>
          (timeClass === 'all' || game.timeClass === timeClass) &&
          (outcome === 'all' || outcomeOf(game) === outcome) &&
          (!opening || (openingFamily(game.opening) === opening && (!color || game.you === color))),
      ),
    [games, timeClass, outcome, opening, color],
  );
  const visible = filtered.slice(0, shown);
  const unreviewed = filtered.filter((game) => !digests[game.id]).slice(0, 25);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>{opening ?? 'Games'}</h1>
          {opening ? (
            <p>
              <Link to="/games" className="text-link">Show all games</Link>
            </p>
          ) : null}
        </div>
        <ImportForm />
      </header>

      <div className="games-bar">
        <select className="select" aria-label="Time control" value={timeClass} onChange={(event) => setTimeClass(event.target.value)}>
          <option value="all">All time controls</option>
          <option value="rapid">Rapid</option>
          <option value="blitz">Blitz</option>
          <option value="bullet">Bullet</option>
          <option value="daily">Daily</option>
        </select>
        <select className="select" aria-label="Result" value={outcome} onChange={(event) => setOutcome(event.target.value)}>
          <option value="all">All results</option>
          <option value="win">Wins</option>
          <option value="loss">Losses</option>
          <option value="draw">Draws</option>
        </select>
        {username ? (
          <button type="button" className="button quiet" disabled={syncing} onClick={() => void syncGames({ force: true })}>
            <RefreshCw size={17} aria-hidden="true" className={syncing ? 'spin' : ''} />
            {syncing ? 'Checking Chess.com…' : 'Check for new games'}
          </button>
        ) : null}
        {unreviewed.length > 0 ? (
          <button type="button" className="button games-bulk" disabled={reviewing} onClick={() => reviewLater(unreviewed.map((game) => game.id))}>
            {reviewing ? 'Reviewing…' : `Review ${unreviewed.length === 1 ? 'the latest' : `latest ${unreviewed.length}`}`}
          </button>
        ) : null}
      </div>
      {syncError ? <p className="error" role="alert">{syncError}</p> : null}

      {visible.length > 0 ? (
        <ul className="games">
          {visible.map((game) => (
            <GameRow key={game.id} game={game} digest={digests[game.id]} />
          ))}
        </ul>
      ) : (
        <p className="muted games-empty">
          {games.length > 0 ? 'No games match those filters.' : username ? 'No games yet. Play one on Chess.com and it will show up here.' : 'Paste a PGN above, or add your Chess.com username in Settings to load your games.'}
        </p>
      )}

      {filtered.length > shown ? (
        <button type="button" className="button" onClick={() => setShown(shown + pageSize)}>
          Show more
        </button>
      ) : olderMonths.length > 0 ? (
        <button type="button" className="button" disabled={syncing} onClick={() => void loadOlderMonth()}>
          {syncing ? 'Loading…' : `Load games from ${monthName(olderMonths[0])}`}
        </button>
      ) : null}
    </div>
  );
}

const GameRow = memo(function GameRow({ game, digest }: { game: Game; digest?: Digest }) {
  const outcome = outcomeOf(game);
  const elo = ratingOf(game, 'opponent');
  const accuracy = digest?.you ? digest.accuracy[digest.you] : null;
  const marks = (['brilliant', 'blunder', 'mistake', 'miss'] as const).filter((name) => digest?.counts[name]);

  return (
    <li>
      <Link to={`/game/${encodeURIComponent(game.id)}`} className="game-row">
        <span className={`game-result ${outcome}`}>{outcomeNames[outcome]}</span>
        <span className="game-who">
          <strong>
            {game.you ? opponentOf(game) : `${game.white} against ${game.black}`}
            {elo ? <span className="numeric"> {elo}</span> : null}
          </strong>
          <span className="muted small">{openingFamily(game.opening) ?? 'Unknown opening'}</span>
        </span>
        <span className="game-how muted small">
          {game.timeClass ? game.timeClass[0].toUpperCase() + game.timeClass.slice(1) : ''} {endingText(game)}
        </span>
        <span className="game-marks numeric">
          {marks.map((name) => (
            <span key={name} aria-label={`${digest!.counts[name]} ${name}`}>
              <Glyph classification={name} />
              {digest!.counts[name]}
            </span>
          ))}
        </span>
        <span className="game-accuracy numeric">{accuracy !== null ? `${accuracy.toFixed(0)}%` : <span className="muted small">Not reviewed</span>}</span>
        <time className="muted small" dateTime={new Date(game.endTime).toISOString()}>
          {new Date(game.endTime).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
        </time>
      </Link>
    </li>
  );
});

function ImportForm() {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  function submit(event: FormEvent) {
    event.preventDefault();
    // Enter gets here even while the button is disabled.
    if (busy || !text.trim()) return;
    setBusy(true);
    setError('');
    importGame(text)
      .then((id) => navigate(`/game/${encodeURIComponent(id)}`))
      .catch((caught: Error) => setError(caught.message))
      .finally(() => setBusy(false));
  }

  return (
    <form className="import" onSubmit={submit}>
      <label className="field">
        <span className="small muted">PGN or Chess.com link</span>
        {/* A textarea, because pasting a PGN into an input drops its line breaks. */}
        <textarea
          rows={1}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.shiftKey || text.includes('\n')) return;
            event.preventDefault();
            event.currentTarget.form!.requestSubmit();
          }}
          spellCheck={false}
        />
      </label>
      <button className="button" disabled={busy || !text.trim()}>
        {busy ? 'Finding it…' : 'Review'}
      </button>
      {error ? <p className="error small" role="alert">{error}</p> : null}
    </form>
  );
}

function monthName(month: string): string {
  return new Date(`${month.replace('/', '-')}-15`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}
