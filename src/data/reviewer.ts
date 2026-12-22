import { Engine, EnginePool, isAbortError, type EngineAnalysis } from '../chess/engine';
import { findChance } from '../chess/chance';
import { loadOpeningBook } from '../chess/openings';
import { parsePgn, reviewMove, timeSpent, type ReviewMove } from '../chess/review';
import { addMistakes } from '../training/cards';
import { readOne, save } from './db';
import { digestReview } from './digest';
import { movesKey, type Game } from './game';
import { addDigest, findGame, onOutdated, setGameSide } from './library';
import { createStore } from './store';

/** Deep enough to trust at club level, and capped so a sharp position can't stall a review. */
const search = { depth: 16, nodes: 250_000, multiPv: 2 };
/** Engines hold a lot of memory, so let them go when nothing has needed them for a while. */
const idleMs = 60_000;

/** `key` ties a review to the exact moves it was made from. */
export type SavedReview = { gameId: string; key: string; moves: ReviewMove[] };

type ReviewerState = {
  activeId: string | null;
  /** The moves being reviewed, as a `movesKey`. The game can be corrected while the engine is working. */
  activeKey: string | null;
  /** Moves finished so far in the active game. */
  moves: ReviewMove[];
  total: number;
  queue: string[];
  /** Size of the current batch, for "3 of 10". */
  batch: number;
  errors: Record<string, string>;
};

export const reviewer = createStore<ReviewerState>({
  activeId: null,
  activeKey: null,
  moves: [],
  total: 0,
  queue: [],
  batch: 0,
  errors: {},
});

let pool: EnginePool | null = null;
let live: Engine | null = null;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let controller: AbortController | null = null;

function enginePool(): EnginePool {
  clearTimeout(idleTimer);
  pool ??= new EnginePool(Math.max(1, Math.min(10, Math.floor((navigator.hardwareConcurrency || 4) * 0.65))));
  return pool;
}

/** A separate engine for the position on the board, so exploring never waits behind a review. */
export function liveEngine(): Engine {
  live ??= new Engine();
  return live;
}

/** Starts loading engines before they're needed, e.g. while a game is still being fetched. */
export function warmUp(): void {
  enginePool().prepare().catch(() => undefined);
  loadOpeningBook().catch(() => undefined);
}

/** The last finished review, so opening it doesn't race the write to storage. */
let latest: SavedReview | null = null;

export async function savedReview(gameId: string): Promise<ReviewMove[] | null> {
  const game = findGame(gameId);
  if (!game) return null;
  const review = latest?.gameId === gameId ? latest : await readOne<SavedReview>('reviews', gameId);
  return review?.key === movesKey(game.pgn) ? review.moves : null;
}

function keyOf(gameId: string): string | null {
  const game = findGame(gameId);
  return game ? movesKey(game.pgn) : null;
}

/** Reviews a game now, ahead of anything queued. */
export function reviewNow(gameId: string): void {
  const { activeId, activeKey, queue, errors, batch } = reviewer.get();
  if (activeId === gameId && activeKey === keyOf(gameId)) return;
  const waiting = queue.filter((id) => id !== gameId);
  // A background review that gets interrupted goes back in line.
  if (activeId && activeId !== gameId) waiting.unshift(activeId);
  const others = { ...errors };
  delete others[gameId];
  reviewer.set({ queue: [gameId, ...waiting], errors: others, batch: Math.max(batch, waiting.length + 1) });
  if (activeId) controller?.abort();
  else void work();
}

export function reviewLater(gameIds: string[]): void {
  const { activeId, queue, batch } = reviewer.get();
  const added = gameIds.filter((id) => id !== activeId && !queue.includes(id));
  if (added.length === 0) return;
  reviewer.set({ queue: [...queue, ...added], batch: batch + added.length });
  if (!activeId) void work();
}

// The moves are usually the same, so this mostly comes down to reading the saved review again.
onOutdated(reviewLater);

export function stopReviewing(): void {
  reviewer.set({ queue: [], batch: 0 });
  controller?.abort();
}

let working = false;

async function work(): Promise<void> {
  if (working) return;
  working = true;
  try {
    for (;;) {
      const [next, ...queue] = reviewer.get().queue;
      if (!next) break;
      reviewer.set({ activeId: next, activeKey: keyOf(next), queue, moves: [], total: 0 });
      controller = new AbortController();
      try {
        await reviewGame(next, controller.signal);
      } catch (error) {
        if (!isAbortError(error)) {
          const message = error instanceof Error ? error.message : 'The review failed.';
          reviewer.set({ errors: { ...reviewer.get().errors, [next]: message } });
        }
      }
    }
  } finally {
    working = false;
    controller = null;
    reviewer.set({ activeId: null, activeKey: null, moves: [], total: 0, batch: 0 });
    idleTimer = setTimeout(() => {
      pool?.dispose();
      pool = null;
    }, idleMs);
  }
}

async function reviewGame(gameId: string, signal: AbortSignal): Promise<void> {
  const game = findGame(gameId);
  if (!game) throw new Error("That game isn't in your library any more.");

  const parsed = parsePgn(game.pgn);
  const spent = timeSpent(parsed.clocks, game.timeControl ?? parsed.headers.TimeControl);

  // Already analysed, but the side it was seen from or the clocks have changed.
  const saved = await savedReview(gameId);
  if (saved) {
    const timed = saved.map((move, index) => ({ ...move, clock: parsed.clocks[index], spent: spent[index] }));
    if (saved.some((move, index) => move.clock !== timed[index].clock || move.spent !== timed[index].spent)) keep(game, timed);
    return finish(game, timed);
  }

  reviewer.set({ total: parsed.moves.length });
  const book = await loadOpeningBook().catch(() => null);
  const engines = enginePool();

  // Queue every position up front so all engines stay busy. Results are read back in move order.
  const analyses = new Map<string, Promise<EngineAnalysis>>();
  for (const fen of [parsed.startingFen, ...parsed.moves.map((move) => move.after)]) {
    if (analyses.has(fen)) continue;
    const analysis = engines.analyze(fen, { ...search, signal });
    // Rejections are handled where each result is awaited.
    analysis.catch(() => undefined);
    analyses.set(fen, analysis);
  }

  // Missed sacrifices are only worth knowing about on your own side.
  const chances = parsed.moves.map((move) => {
    if (game.you && move.color !== game.you) return null;
    const chance = analyses.get(move.before)!.then((known) => (signal.aborted ? null : findChance(move.before, known, (fen, options) => engines.analyze(fen, options), { ...search, signal })));
    chance.catch(() => undefined);
    return chance;
  });

  const moves: ReviewMove[] = [];
  const publish = throttle(() => {
    if (!signal.aborted && reviewer.get().activeId === gameId) reviewer.set({ moves: [...moves] });
  });
  let inBook = book !== null;
  for (const [index, move] of parsed.moves.entries()) {
    const [before, after, chance] = await Promise.all([analyses.get(move.before)!, analyses.get(move.after)!, chances[index]]);
    inBook = inBook && book!.isBook(move.after);
    moves.push(
      reviewMove({ ply: index + 1, move, before, after, bookMove: inBook, clock: parsed.clocks[index], spent: spent[index], repetition: parsed.repetition && index === parsed.moves.length - 1, chance }),
    );
    publish();
  }
  if (signal.aborted) return;

  reviewer.set({ moves });
  keep(game, moves);
  finish(game, moves);
}

function keep(game: Game, moves: ReviewMove[]): void {
  latest = { gameId: game.id, key: movesKey(game.pgn), moves };
  save('reviews', latest);
}

/** Turns a review into progress and practice. The game may have changed while the engine was working. */
function finish(reviewed: Game, moves: ReviewMove[]): void {
  const game = findGame(reviewed.id);
  if (!game) return;
  if (game.pgn !== reviewed.pgn) {
    const { queue, batch } = reviewer.get();
    return reviewer.set({ queue: [...queue, game.id], batch: batch + 1 });
  }
  addDigest(digestReview(game.id, moves, game.you));
  addMistakes(game, moves);
}

/** For pasted games, where we can't tell which player is the user. */
export async function chooseSide(gameId: string, you: 'w' | 'b'): Promise<void> {
  setGameSide(gameId, you);
  const [game, moves] = [findGame(gameId), await savedReview(gameId)];
  if (!game || !moves) return;
  finish(game, moves);
}

/** At most one update per frame: results can land far faster than the page can draw them. */
function throttle(run: () => void): () => void {
  let pending = false;
  return () => {
    if (pending) return;
    pending = true;
    setTimeout(() => {
      pending = false;
      run();
    }, 32);
  };
}
