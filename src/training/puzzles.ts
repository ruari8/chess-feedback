import { follow, followKey, readAll, readKey, save, saveKey } from '../data/db';
import { createStore } from '../data/store';
import { themeIndex, themes } from './themes';

/** [id, position before the opponent's move, moves, rating, theme indexes]. The first move is the opponent's. */
export type Puzzle = [id: string, fen: string, moves: string, rating: number, themes: number[]];

export type PuzzleMode = 'mix' | 'theme' | 'clock' | 'set';

export type Attempt = {
  at: number;
  id: string;
  rating: number;
  themes: number[];
  correct: boolean;
  ms: number;
  mode: PuzzleMode;
};

export type PuzzleSet = {
  puzzles: Puzzle[];
  /** Position in the current pass. */
  index: number;
  /** Results of the current pass so far. */
  correct: number;
  ms: number;
  passes: Array<{ at: number; correct: number; ms: number }>;
};

type PuzzleState = {
  rating: number;
  attempts: Attempt[];
  clockBest: number;
  set: PuzzleSet | null;
};

export const startingRating = 1200;
export const puzzleStore = createStore<PuzzleState>({ rating: startingRating, attempts: [], clockBest: 0, set: null });

const [lowestBand, highestBand] = [600, 2100];
const bands = new Map<number, Promise<Puzzle[]>>();
const solved = new Set<string>();

follow<Attempt>('attempts', (rows) => {
  rows.forEach((attempt) => solved.add(attempt.id));
  puzzleStore.set({ attempts: [...puzzleStore.get().attempts, ...rows].sort((a, b) => a.at - b.at) });
});
followKey<number>('puzzleRating', (rating) => puzzleStore.set({ rating }));
followKey<number>('clockBest', (clockBest) => puzzleStore.set({ clockBest }));
followKey<PuzzleSet>('puzzleSet', (set) => puzzleStore.set({ set }));

export async function loadPuzzles(): Promise<void> {
  const [attempts, rating, clockBest, set] = await Promise.all([
    readAll<Attempt>('attempts'),
    readKey<number>('puzzleRating'),
    readKey<number>('clockBest'),
    readKey<PuzzleSet>('puzzleSet'),
  ]);
  attempts.forEach((attempt) => solved.add(attempt.id));
  puzzleStore.set({ attempts, rating: rating ?? startingRating, clockBest: clockBest ?? 0, set: set ?? null });
}

const bandOf = (rating: number) => Math.max(lowestBand, Math.min(highestBand, Math.floor(rating / 100) * 100));

function loadBand(band: number): Promise<Puzzle[]> {
  let loading = bands.get(band);
  if (!loading) {
    loading = fetch(`/puzzle-data/${band}.json`)
      .then((response) => {
        if (!response.ok) throw new Error(String(response.status));
        return response.json() as Promise<Puzzle[]>;
      })
      .catch(() => {
        throw new Error("The puzzles couldn't be loaded. Check your connection and try again.");
      });
    loading.catch(() => bands.delete(band));
    bands.set(band, loading);
  }
  return loading;
}

/**
 * Picks unseen puzzles near a rating. `focus` themes make up about half of
 * the picks, so sessions lean on weak spots without giving the answer away.
 */
export async function pickPuzzles(options: {
  rating: number;
  count: number;
  theme?: string;
  focus?: string[];
  spread?: number;
  exclude?: Iterable<string>;
}): Promise<Puzzle[]> {
  const { rating, count, theme, focus = [], spread = 120 } = options;
  const target = Math.max(lowestBand + 50, Math.min(highestBand + 50, rating));
  const exclude = new Set(options.exclude);
  const wanted = theme ? themeIndex(theme) : -1;
  const focused = focus.map(themeIndex).filter((index) => index >= 0);

  // Widen the search until there's enough to choose from. Low bands and rare themes run thin.
  for (let reach = spread; ; reach += 200) {
    const names = new Set([bandOf(target - reach), bandOf(target), bandOf(target + reach)]);
    for (let band = bandOf(target - reach); band <= bandOf(target + reach); band += 100) names.add(band);
    const pool = (await Promise.all([...names].map(loadBand)))
      .flat()
      .filter((puzzle) => Math.abs(puzzle[3] - target) <= reach && !exclude.has(puzzle[0]) && (wanted < 0 || puzzle[4].includes(wanted)));
    const fresh = pool.filter((puzzle) => !solved.has(puzzle[0]));
    const everything = reach > highestBand;
    if (fresh.length < count && !everything) continue;

    const from = fresh.length >= count ? fresh : pool;
    const weak = from.filter((puzzle) => puzzle[4].some((index) => focused.includes(index)));
    const picked = new Map<string, Puzzle>();
    const take = (source: Puzzle[], limit: number) => {
      for (const puzzle of shuffled(source)) {
        if (picked.size >= limit) break;
        picked.set(puzzle[0], puzzle);
      }
    };
    take(weak, Math.round(count / 2));
    take(from, count);
    return shuffled([...picked.values()]);
  }
}

/** Expected-score rating update. Moves quickly at first, then settles. */
export function nextRating(rating: number, puzzleRating: number, correct: boolean, played: number): number {
  const expected = 1 / (1 + 10 ** ((puzzleRating - rating) / 400));
  const k = played < 20 ? 60 : played < 60 ? 32 : 20;
  return Math.round(Math.max(500, Math.min(2400, rating + k * ((correct ? 1 : 0) - expected))));
}

/** Only mixed puzzles are rated: knowing the theme or repeating a set makes them easier. */
export function recordAttempt(puzzle: Puzzle, correct: boolean, ms: number, mode: PuzzleMode): void {
  const { attempts, rating } = puzzleStore.get();
  const attempt: Attempt = { at: uniqueTime(attempts), id: puzzle[0], rating: puzzle[3], themes: puzzle[4], correct, ms: Math.round(ms), mode };
  solved.add(puzzle[0]);
  save('attempts', attempt);

  const changes: Partial<PuzzleState> = { attempts: [...attempts, attempt] };
  if (mode === 'mix') {
    const played = attempts.reduce((count, item) => count + (item.mode === 'mix' ? 1 : 0), 0);
    changes.rating = nextRating(rating, puzzle[3], correct, played);
    saveKey('puzzleRating', changes.rating);
  }
  puzzleStore.set(changes);
}

/** `at` is the storage key, so two attempts can't share a millisecond. */
function uniqueTime(attempts: Attempt[]): number {
  return Math.max(Date.now(), (attempts.at(-1)?.at ?? 0) + 1);
}

export function recordClockRun(score: number): boolean {
  if (score <= puzzleStore.get().clockBest) return false;
  puzzleStore.set({ clockBest: score });
  saveKey('clockBest', score);
  return true;
}

export const setSize = 30;

export async function newPuzzleSet(focus: string[]): Promise<void> {
  // Slightly below your level: the point is speed and recognition, not struggle.
  const puzzles = await pickPuzzles({ rating: puzzleStore.get().rating - 100, count: setSize, focus, spread: 150 });
  updateSet({ puzzles, index: 0, correct: 0, ms: 0, passes: [] });
}

export function recordSetResult(correct: boolean, ms: number): void {
  const { set } = puzzleStore.get();
  if (!set) return;
  const next = { ...set, index: set.index + 1, correct: set.correct + (correct ? 1 : 0), ms: set.ms + Math.round(ms) };
  updateSet(
    next.index < set.puzzles.length
      ? next
      : { ...set, index: 0, correct: 0, ms: 0, passes: [...set.passes, { at: Date.now(), correct: next.correct, ms: next.ms }] },
  );
}

function updateSet(set: PuzzleSet): void {
  puzzleStore.set({ set });
  saveKey('puzzleSet', set);
}

export type ThemeStat = { key: string; attempts: number; accuracy: number };

/** Accuracy over the last attempts at each theme. */
export function themeStats(attempts: Attempt[], window = 40): ThemeStat[] {
  return themes.flatMap((theme, index) => {
    const recent = attempts.filter((attempt) => attempt.themes.includes(index)).slice(-window);
    if (recent.length === 0) return [];
    return [{ key: theme.key, attempts: recent.length, accuracy: recent.filter((attempt) => attempt.correct).length / recent.length }];
  });
}

export function shuffled<T>(items: T[]): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[other]] = [copy[other], copy[index]];
  }
  return copy;
}
