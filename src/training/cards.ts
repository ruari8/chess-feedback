import type { ErrorTag } from '../chess/coach';
import { explainMove } from '../chess/coach';
import { isError, moveToUci, parsePgn, type ReviewMove } from '../chess/review';
import { follow, readAll, remove, save } from '../data/db';
import { opponentOf, type Game } from '../data/game';
import { createStore } from '../data/store';
import type { Puzzle } from './puzzles';

/** One game in which you made a mistake. */
export type Source = {
  gameId: string;
  opponent: string;
  playedAt: number;
  move: ReviewMove;
  /** The opponent's move just before, in UCI. */
  previous?: string;
  tag: ErrorTag;
  theme: string;
};

/** Something you got wrong, coming back at growing intervals until it sticks. */
export type Card = {
  id: string;
  /** How many times in a row it was right. Indexes `intervals`. */
  box: number;
  /** Local midnight of the day it's next due, in ms. */
  due: number;
  added: number;
  reps: number;
} & (
  /** One card per position, with every game that reached it and went wrong there. Newest first, never empty. */
  | { kind: 'mistake'; sources: Source[] }
  | { kind: 'puzzle'; puzzle: Puzzle }
);

/** Days until a card comes back after 1, 2, 3… correct answers in a row. */
export const intervals = [1, 3, 7, 16, 35];
const mistakesPerGame = 3;

export const cardStore = createStore<{ cards: Record<string, Card> }>({ cards: {} });

follow<Card>('cards', (rows) => cardStore.set({ cards: { ...cardStore.get().cards, ...Object.fromEntries(rows.map((card) => [card.id, card])) } }), drop);

export async function loadCards(): Promise<void> {
  const cards = await readAll<Card>('cards');
  cardStore.set({ cards: Object.fromEntries(cards.map((card) => [card.id, card])) });
}

function put(...cards: Card[]): void {
  if (cards.length === 0) return;
  cardStore.set({ cards: { ...cardStore.get().cards, ...Object.fromEntries(cards.map((card) => [card.id, card])) } });
  save('cards', ...cards);
}

/** Turns the costliest teachable errors of a reviewed game into cards. */
export function addMistakes(game: Game, moves: ReviewMove[]): void {
  if (!game.you) return;
  const known = cardStore.get().cards;
  const now = Date.now();

  const teachable = moves
    .filter((move) => move.color === game.you && isError(move) && move.bestSan && move.winBefore >= 20)
    .map((move) => ({ move, ...explainMove(move, game.you) }))
    // Slow positional drift has no single right answer to learn.
    .filter(({ tag }) => tag !== null && tag !== 'positional' && tag !== 'king-safety')
    .sort((a, b) => b.move.winBefore - b.move.winAfter - (a.move.winBefore - a.move.winAfter))
    .slice(0, mistakesPerGame);

  put(
    ...teachable.map(({ move, tag, theme }): Card => {
      const id = `m:${move.before.split(' ').slice(0, 4).join(' ')}`;
      const source: Source = { gameId: game.id, opponent: opponentOf(game), playedAt: game.endTime, move, previous: moves[move.ply - 2]?.uci, tag: tag!, theme: theme ?? 'mix' };
      const existing = known[id];
      if (existing?.kind !== 'mistake') return { id, kind: 'mistake', sources: [source], box: 0, due: startOfDay(now), added: now, reps: 0 };

      const others = existing.sources.filter((item) => item.gameId !== game.id);
      const sources = [source, ...others].sort((a, b) => b.playedAt - a.playedAt);
      // The same mistake in a later game: bring it straight back. Looking at a game again, or at an older one, changes nothing.
      const repeated = others.length === existing.sources.length && sources[0] === source;
      return { ...existing, sources, ...(repeated ? { box: 0, due: startOfDay(now) } : {}) };
    }),
  );
}

/** Keeps only the mistakes you still made, for games whose moves or side have changed. */
export function reconcileCards(games: Game[]): void {
  const changed = new Map(games.map((game) => [game.id, game]));
  const played = new Map<string, Set<string>>();
  const movesBy = (game: Game) => {
    if (!played.has(game.id)) played.set(game.id, new Set(yourMoves(game)));
    return played.get(game.id)!;
  };
  const holds = ({ gameId, move }: Source) => {
    const game = changed.get(gameId);
    // Not knowing your side says nothing about the mistake, and a mistyped username shouldn't cost you your progress.
    return !game?.you || movesBy(game).has(`${move.before} ${move.uci}`);
  };
  const kept: Card[] = [];
  const gone: string[] = [];
  for (const card of Object.values(cardStore.get().cards)) {
    if (card.kind !== 'mistake' || card.sources.every(holds)) continue;
    const sources = card.sources.filter(holds);
    if (sources.length > 0) kept.push({ ...card, sources });
    else gone.push(card.id);
  }
  put(...kept);
  drop(gone);
  remove('cards', gone);
}

function yourMoves(game: Game): string[] {
  try {
    return parsePgn(game.pgn).moves.flatMap((move) => (move.color === game.you ? [`${move.before} ${moveToUci(move)}`] : []));
  } catch {
    return [];
  }
}

function drop(ids: string[]): void {
  if (ids.length === 0) return;
  const cards = { ...cardStore.get().cards };
  ids.forEach((id) => delete cards[id]);
  cardStore.set({ cards });
}

export function addFailedPuzzle(puzzle: Puzzle): void {
  const id = `p:${puzzle[0]}`;
  const now = Date.now();
  put({ id, kind: 'puzzle', puzzle, box: 0, due: addDays(now, 1), added: cardStore.get().cards[id]?.added ?? now, reps: cardStore.get().cards[id]?.reps ?? 0 });
}

/** Moves a card along after an answer. Wrong answers start over tomorrow. */
export function schedule<T extends Pick<Card, 'box' | 'due' | 'reps'>>(card: T, correct: boolean, now: number): T {
  if (!correct) return { ...card, box: 0, due: addDays(now, 1), reps: card.reps + 1 };
  const box = card.box + 1;
  return { ...card, box, due: addDays(now, intervals[box - 1] ?? 0), reps: card.reps + 1 };
}

export function answerCard(id: string, correct: boolean): void {
  const card = cardStore.get().cards[id];
  if (card) put(schedule(card, correct, Date.now()));
}

/** Learned once the longest wait has been answered correctly too. */
export const isLearned = (card: Pick<Card, 'box'>) => card.box > intervals.length;

/** Cards to practise today: your own mistakes first, the most recent games ahead of older ones. */
export function dueCards(cards: Record<string, Card>, now: number): Card[] {
  const order = (card: Card) => (card.kind === 'mistake' ? card.sources[0].playedAt : 0);
  return Object.values(cards)
    .filter((card) => !isLearned(card) && card.due <= now)
    .sort((a, b) => order(b) - order(a) || a.due - b.due);
}

export function startOfDay(time: number): number {
  return new Date(time).setHours(0, 0, 0, 0);
}

function addDays(time: number, days: number): number {
  const date = new Date(startOfDay(time));
  date.setDate(date.getDate() + days);
  return date.getTime();
}
