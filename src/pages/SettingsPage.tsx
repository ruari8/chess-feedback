import { useEffect, useState, type FormEvent } from 'react';
import { loadPieces, look, pieceSets, piecesOf, setLook, themeOf, themes } from '../app/look';
import { createBackup, restoreBackup } from '../data/backup';
import { library, setUsername, syncGames } from '../data/library';
import { useStore } from '../data/store';
import { planStore, setWorkload, workloads, type Workload } from '../training/plan';
import { Board } from '../components/Board';
import './settings.css';

export default function SettingsPage() {
  const username = useStore(library, (state) => state.username);
  const syncing = useStore(library, (state) => state.syncing);
  const syncError = useStore(library, (state) => state.syncError);
  const count = useStore(library, (state) => state.games.length);
  const workload = useStore(planStore, (state) => state.workload);
  const [name, setName] = useState(username);
  const [message, setMessage] = useState('');

  function saveName(event: FormEvent) {
    event.preventDefault();
    setUsername(name);
    void syncGames({ force: true });
  }

  async function download() {
    const url = URL.createObjectURL(await createBackup(username));
    const link = document.createElement('a');
    link.href = url;
    link.download = `chess-feedback-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }

  async function restore(file: File | undefined) {
    if (!file) return;
    try {
      await restoreBackup(file);
      window.location.assign('/');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The backup could not be read.');
    }
  }

  return (
    <div className="page settings">
      <h1>Settings</h1>

      <section>
        <h2>Chess.com account</h2>
        <form onSubmit={saveName}>
          <label className="field">
            Username
            <input value={name} onChange={(event) => setName(event.target.value)} autoCapitalize="none" autoComplete="username" spellCheck={false} />
          </label>
          <button className="button" disabled={syncing || !name.trim()}>{syncing ? 'Getting games…' : 'Save and get games'}</button>
        </form>
        {syncError ? <p className="error" role="alert">{syncError}</p> : <p className="muted small">{count} games on this device.</p>}
      </section>

      <Looks />

      <section>
        <h2>Daily work</h2>
        <div className="workloads" role="radiogroup" aria-label="Daily work">
          {(Object.keys(workloads) as Workload[]).map((key) => {
            const { label, goals } = workloads[key];
            return (
              <label key={key}>
                <input type="radio" name="workload" checked={workload === key} onChange={() => setWorkload(key)} />
                <strong>{label}</strong>
                <span>
                  {goals.reviews} {goals.reviews === 1 ? 'review' : 'reviews'}, {goals.mistakes} mistakes, {goals.puzzles} puzzles
                </span>
              </label>
            );
          })}
        </div>
      </section>

      <section>
        <h2>Backup</h2>
        <p className="muted">Everything is stored in this browser only. Save a copy before clearing browser data or switching machines.</p>
        <div className="actions">
          <button type="button" className="button" onClick={() => void download()}>Download backup</button>
          <label className="button">
            Restore from a file
            <input type="file" accept="application/json,.json" className="visually-hidden" onChange={(event) => void restore(event.target.files?.[0])} />
          </label>
        </div>
        <p className="muted small">Restoring replaces the games and progress on this device.</p>
        {message ? <p className="error" role="alert">{message}</p> : null}
      </section>

      <section>
        <h2>Keyboard</h2>
        <dl className="keys">
          <div><dt><kbd>←</kbd> <kbd>→</kbd></dt><dd>Step through moves</dd></div>
          <div><dt><kbd>↑</kbd> <kbd>↓</kbd></dt><dd>Jump between key moments</dd></div>
          <div><dt><kbd>T</kbd></dt><dd>Show what the other side is threatening</dd></div>
          <div><dt><kbd>F</kbd></dt><dd>Flip the board</dd></div>
          <div><dt><kbd>Esc</kbd></dt><dd>Leave a line and go back to the game</dd></div>
          <div><dt><kbd>H</kbd></dt><dd>Hint, in puzzles</dd></div>
          <div><dt><kbd>Enter</kbd></dt><dd>Next puzzle, or try again</dd></div>
        </dl>
      </section>
    </div>
  );
}

/** A normal middlegame with every kind of piece on it, a move just played and one suggested. */
const sample = {
  fen: 'r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQK2R w KQ - 0 7',
  lastMove: 'e8g8',
  arrows: [{ uci: 'c1g5', tone: 'best' as const }],
};
const previewRows = [['bR', 'bN', 'bQ', 'bK'], ['wP', 'wB', 'wQ', 'wK']];

function Looks() {
  const { theme, pieces } = useStore(look, (state) => state);
  // Only the set in use is loaded until now.
  useEffect(() => {
    pieceSets.forEach(({ id }) => void loadPieces(id).catch(() => undefined));
  }, []);

  return (
    <section>
      <h2>Look</h2>
      <div className="look-picker">
        <div className="look-sample" inert>
          <Board fen={sample.fen} orientation="w" lastMove={sample.lastMove} arrows={sample.arrows} />
        </div>
        <div className="look-choices">
          <h3>Theme</h3>
          <div className="looks" role="radiogroup" aria-label="Theme">
            {themes.map(({ id, name }) => (
              <label key={id} className="look" data-theme={id} data-pieces={piecesOf({ theme: id, pieces })}>
                <input type="radio" name="theme" checked={theme === id} onChange={() => setLook({ theme: id })} />
                <PreviewBoard rows={previewRows} />
                <strong>{name}</strong>
              </label>
            ))}
          </div>
          <h3>Pieces</h3>
          <div className="looks sets" role="radiogroup" aria-label="Pieces">
            {[{ id: null, name: 'Same as the theme' }, ...pieceSets].map(({ id, name }) => (
              <label key={id} className="look" data-pieces={id ?? themeOf(theme).pieces}>
                <input type="radio" name="pieces" checked={pieces === id} onChange={() => setLook({ pieces: id })} />
                <PreviewBoard rows={[['wK', 'bQ', 'wN', 'bP']]} />
                <strong>{name}</strong>
              </label>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

function PreviewBoard({ rows }: { rows: string[][] }) {
  return (
    <span className="look-board" aria-hidden="true">
      {rows.map((row, y) => row.map((piece, x) => <span key={piece} className={(x + y) % 2 ? 'dark' : ''}><span className={`piece-image ${piece}`} /></span>))}
    </span>
  );
}
