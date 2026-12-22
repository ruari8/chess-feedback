import { parsePgn } from '../chess/review';
import { reconcileCards } from '../training/cards';
import { chessComGameId, fetchMonth, fetchMonths, fetchRatings, normalizeUsername, type Ratings } from './chessCom';
import { follow, followKey, readAll, readKey, remove, save, saveKey } from './db';
import type { Digest } from './digest';
import { gameFromPgn, hashText, movesKey, type Game } from './game';
import { createStore } from './store';

const usernameKey = 'chess-feedback:chess-com-username';
/** Enough history for the progress page to mean something without a long first load. */
const firstSyncGames = 150;

/** `through` is the newest month fetched and `older` the months not loaded yet, both as "2026/12". */
type History = { through: string; older: string[] };

type Library = {
  ready: boolean;
  username: string;
  /** Newest first. */
  games: Game[];
  digests: Record<string, Digest>;
  ratings: Ratings;
  syncing: boolean;
  syncError: string | null;
  /** How far each player's games have been fetched. Missing until their first fetch has finished. */
  history: Record<string, History>;
};

export const library = createStore<Library>({
  ready: false,
  username: normalizeUsername(readLocal(usernameKey) ?? ''),
  games: [],
  digests: {},
  ratings: {},
  syncing: false,
  syncError: null,
  history: {},
});

/** Tells two games with the same moves apart. */
const identity = ['White', 'Black', 'Result', 'Date', 'UTCDate', 'UTCTime'];

let lastSync = 0;

export async function loadLibrary(): Promise<void> {
  const [games, digests, ratings, history] = await Promise.all([
    readAll<Game>('games'),
    readAll<Digest>('digests'),
    readKey<Ratings>('ratings'),
    readKey<Library['history']>('history'),
  ]);
  library.set({
    ready: true,
    games: newestFirst([...library.get().games, ...games]),
    digests: Object.fromEntries(digests.map((digest) => [digest.gameId, digest])),
    ratings: ratings ?? {},
    history: history ?? {},
  });
  clearOldReviewCache();
}

export function setUsername(value: string): void {
  const username = normalizeUsername(value);
  const { username: previous, games } = library.get();
  if (username === previous) return;
  rememberUsername(username);
  lastSync = 0;
  library.set({ username, syncError: null, ratings: {} });

  // Every game is seen from one side, so a new name means looking at them again.
  const changed = games
    .filter((game) => isMine(game, previous) || isMine(game, username))
    .map((game) => ({ ...game, you: sideOf(game, username) }))
    .filter((game) => game.you !== findGame(game.id)?.you);
  outdatedListener(replaceGames(changed));
}

/** Only what this browser starts up with. A restored backup already has its games the right way round. */
export function rememberUsername(username: string): void {
  try {
    localStorage.setItem(usernameKey, username);
  } catch {
    // The name just won't be remembered.
  }
}

let outdatedListener: (gameIds: string[]) => void = () => undefined;
/** Calls back with games that lost their analysis because the game itself changed. */
export function onOutdated(listener: (gameIds: string[]) => void): void {
  outdatedListener = listener;
}

/** Pulls new games. Finished months never change, so after the first time only recent ones are fetched. */
export async function syncGames(options: { force?: boolean } = {}): Promise<void> {
  const { username, syncing } = library.get();
  if (!username || syncing || (!options.force && Date.now() - lastSync < 60_000)) return;
  library.set({ syncing: true, syncError: null });
  const current = () => library.get().username === username;

  try {
    const months = await fetchMonths(username);
    const ratings = fetchRatings(username).catch(() => library.get().ratings);
    const history = library.get().history[username];
    const newest = months[0] ?? '';

    if (history) {
      const fresh = await Promise.all(months.filter((month) => month >= history.through).map((month) => fetchMonth(username, month)));
      if (current()) addGames(fresh.flat());
      saveHistory(username, { ...history, through: newest || history.through });
    } else {
      let count = 0;
      while (months.length > 0 && count < firstSyncGames && current()) {
        const games = await fetchMonth(username, months.shift()!);
        count += games.length;
        if (current()) addGames(games);
      }
      // Only recorded once it has all arrived. Half a history would hide the rest for good.
      if (current()) saveHistory(username, { through: newest, older: months });
    }
    const latest = await ratings;
    if (!current()) return;
    lastSync = Date.now();
    library.set({ ratings: latest });
    saveKey('ratings', latest);
  } catch (error) {
    if (current()) library.set({ syncError: error instanceof Error ? error.message : 'Could not load your games.' });
  } finally {
    library.set({ syncing: false });
    if (!current()) void syncGames({ force: true });
  }
}

export async function loadOlderMonth(): Promise<void> {
  const { username, syncing, history } = library.get();
  const past = history[username];
  if (syncing || !past?.older.length) return;
  library.set({ syncing: true, syncError: null });
  try {
    const games = await fetchMonth(username, past.older[0]);
    if (library.get().username === username) {
      addGames(games);
      saveHistory(username, { ...past, older: past.older.slice(1) });
    }
  } catch (error) {
    library.set({ syncError: error instanceof Error ? error.message : 'Could not load older games.' });
  } finally {
    library.set({ syncing: false });
  }
}

function saveHistory(username: string, past: History): void {
  const history = { ...library.get().history, [username]: past };
  library.set({ history });
  saveKey('history', history);
}

/** Adds a pasted PGN, a Chess.com link or a game sent by the extension, and returns its id. */
export async function importGame(input: string, source?: string): Promise<string> {
  const text = input.trim();
  if (!text) throw new Error('Paste a PGN or a Chess.com game link first.');

  if (/^https?:\/\//.test(text)) {
    const id = chessComGameId(text);
    if (!id) throw new Error("That link isn't a Chess.com game. Open the game on Chess.com and copy its address.");
    if (findGame(id)) return id;
    if (!library.get().username) throw new Error('Add your Chess.com username first, so the game can be looked up.');
    await syncGames({ force: true });
    if (findGame(id)) return id;
    throw new Error("That game isn't in your recent Chess.com games. Paste its PGN instead (Share, then PGN).");
  }

  const parsed = parsePgn(text);
  const url = source ?? parsed.headers.Link;
  const id = chessComGameId(url) ?? `pgn-${hashText([identity.map((name) => parsed.headers[name] ?? '').join('|'), movesKey(text)].join(' '))}`;
  const existing = findGame(id);
  // The archive copy has clocks and ratings that a scraped move list may lack.
  if (existing && existing.pgn.length >= text.length) return id;
  addGames([gameFromPgn(text, { id, url, username: library.get().username })]);
  return id;
}

export const findGame = (id: string) => library.get().games.find((game) => game.id === id);

export function addGames(games: Game[]): void {
  const known = new Map(library.get().games.map((game) => [game.id, game]));
  const changed = games.filter((game) => {
    const old = known.get(game.id);
    return !old || old.pgn !== game.pgn || (game.you !== null && old.you !== game.you);
  });
  outdatedListener(replaceGames(changed));
}

export function setGameSide(id: string, you: Game['you']): void {
  const game = findGame(id);
  if (game && game.you !== you) replaceGames([{ ...game, you }]);
}

/** Saves games, drops what was worked out from an earlier version, and returns the ids whose analysis went with it. */
function replaceGames(games: Game[]): string[] {
  if (games.length === 0) return [];
  const { digests } = library.get();
  const known = new Map(library.get().games.map((game) => [game.id, game]));
  const changed = games.filter((game) => {
    const old = known.get(game.id);
    return old && (old.you !== game.you || old.pgn !== game.pgn);
  });
  const outdated = changed.map((game) => game.id).filter((id) => digests[id]);
  mergeGames(games);
  save('games', ...games);
  forgetDigests(outdated);
  remove('digests', outdated);
  reconcileCards(changed);
  return outdated;
}

function mergeGames(games: Game[]): void {
  library.set({ games: newestFirst([...games, ...library.get().games]) });
}

function forgetDigests(ids: string[]): void {
  if (ids.length === 0) return;
  const digests = { ...library.get().digests };
  ids.forEach((id) => delete digests[id]);
  library.set({ digests });
}

export function addDigest(digest: Digest): void {
  library.set({ digests: { ...library.get().digests, [digest.gameId]: digest } });
  save('digests', digest);
}

const sideOf = (game: Game, username: string): Game['you'] =>
  !username ? null : normalizeUsername(game.white) === username ? 'w' : normalizeUsername(game.black) === username ? 'b' : null;
const isMine = (game: Game, username: string) => sideOf(game, username) !== null;

// Changes made in other tabs.
follow<Game>('games', mergeGames);
follow<Digest>(
  'digests',
  (rows) => library.set({ digests: { ...library.get().digests, ...Object.fromEntries(rows.map((digest) => [digest.gameId, digest])) } }),
  forgetDigests,
);
followKey<Ratings>('ratings', (ratings) => library.set({ ratings }));
followKey<Library['history']>('history', (history) => library.set({ history }));
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === usernameKey) library.set({ username: normalizeUsername(event.newValue ?? '') });
  });
}

function newestFirst(games: Game[]): Game[] {
  const unique = new Map<string, Game>();
  for (const game of games) if (!unique.has(game.id)) unique.set(game.id, game);
  return [...unique.values()].sort((a, b) => b.endTime - a.endTime);
}

function readLocal(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Earlier versions cached engine output in localStorage, which slows every page load. */
function clearOldReviewCache(): void {
  try {
    Object.keys(localStorage)
      .filter((key) => key.startsWith('chess-feedback:review:') || key === 'chess-feedback:review-index')
      .forEach((key) => localStorage.removeItem(key));
  } catch {
    // Nothing to clean up.
  }
}
