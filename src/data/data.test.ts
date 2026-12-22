import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./db', () => ({
  tableNames: ['games', 'reviews', 'digests', 'cards', 'days', 'attempts', 'kv'],
  follow: vi.fn(), followKey: vi.fn(), remove: vi.fn(), save: vi.fn(), saveKey: vi.fn(),
  readAll: async () => [], readKey: async () => undefined, readOne: async () => undefined,
}));

import type { ReviewMove } from '../chess/review';
import { parsePgn, reviewMove } from '../chess/review';
import { toGame } from './chessCom';
import { digestReview } from './digest';
import { readBackup } from './backup';
import { gameFromPgn, movesKey, openingFamily, outcomeOf, type Game } from './game';
import { addDigest, addGames, importGame, library, onOutdated, setGameSide, setUsername, syncGames } from './library';
import { addMistakes, answerCard, cardStore, type Card } from '../training/cards';
import { drillTheme, errorBreakdown, openingStats, weakThemes } from './insights';

const pgn = `[Event "Live Chess"]
[White "Someone"]
[Black "Ruari8"]
[Result "0-1"]
[WhiteElo "1040"]
[BlackElo "1060"]
[UTCDate "2026.12.20"]
[UTCTime "10:30:00"]
[ECOUrl "https://www.chess.com/openings/Kings-Pawn-Opening-Wayward-Queen-Attack"]
[Termination "Ruari8 won by checkmate"]

1. f3 {[%clk 0:09:58]} e5 {[%clk 0:09:59]} 2. g4 {[%clk 0:09:50]} Qh4# {[%clk 0:09:57]} 0-1`;

const archived = {
  url: 'https://www.chess.com/game/live/123456',
  pgn,
  rules: 'chess',
  time_class: 'rapid',
  time_control: '600',
  end_time: 1_790_000_000,
  white: { username: 'Someone', rating: 1040, result: 'checkmated' },
  black: { username: 'Ruari8', rating: 1060, result: 'win' },
};

describe('games', () => {
  it('reads a Chess.com archive entry from your side', () => {
    const game = toGame(archived, 'ruari8')!;
    expect(game).toMatchObject({ id: '123456', you: 'b', ending: 'checkmated', result: '0-1', blackElo: 1060 });
    expect(outcomeOf(game)).toBe('win');
  });

  it('skips variants', () => {
    expect(toGame({ ...archived, rules: 'chess960' }, 'ruari8')).toBeNull();
  });

  it('reads a pasted PGN, with and without knowing who you are', () => {
    expect(gameFromPgn(pgn, { id: 'x', username: 'ruari8' })).toMatchObject({ you: 'b', white: 'Someone', result: '0-1' });
    expect(outcomeOf(gameFromPgn(pgn, { id: 'x', username: 'nobody' }))).toBe('unknown');
  });

  it.each([
    ['https://www.chess.com/openings/Scotch-Game-3...d6', 'Scotch Game'],
    ['https://www.chess.com/openings/Caro-Kann-Defense-Advance-Variation', 'Caro-Kann Defense'],
    ['https://www.chess.com/openings/Queens-Pawn-Opening-1...d5', "Queen's Pawn Opening"],
    ['https://www.chess.com/openings/Petrovs-Defense', "Petrov's Defense"],
    ['https://www.chess.com/openings/Ruy-Lopez', 'Ruy Lopez'],
    ['https://example.com/Opening-50%', 'Opening'],
    [undefined, null],
  ])('names the opening in %s', (url, name) => {
    expect(openingFamily(url)).toBe(name);
  });
});

describe('insights', () => {
  const game = (changes: Partial<Game>): Game => ({ ...toGame(archived, 'ruari8')!, ...changes });

  it('scores openings by colour, with draws as half', () => {
    const [stat] = openingStats([game({}), game({ result: '1-0' }), game({ result: '1/2-1/2' })]);
    expect(stat).toMatchObject({ name: "King's Pawn Opening", color: 'b', games: 3, wins: 1, draws: 1, losses: 1, score: 0.5 });
  });

  it('turns a review into the numbers Progress uses', () => {
    const { moves } = parsePgn(pgn);
    const line = (cp: number, pv: string[]) => ({ fen: '', depth: 12, bestMove: pv[0], lines: [{ depth: 12, pv, score: { type: 'cp' as const, value: cp } }] });
    const mate = (value: number, pv: string[]) => ({ fen: '', depth: 12, bestMove: pv[0], lines: [{ depth: 12, pv, score: { type: 'mate' as const, value } }] });
    const [first, second, third] = moves;
    const reviewed: ReviewMove[] = [
      reviewMove({ ply: 1, move: first, before: line(30, ['e2e4']), after: line(20, ['e7e5']), spent: 2 }),
      reviewMove({ ply: 2, move: second, before: line(20, ['e7e5']), after: line(-20, ['d2d3']), spent: 1 }),
      reviewMove({ ply: 3, move: third, before: line(-20, ['d2d3']), after: mate(1, ['d8h4']), spent: 8 }),
    ];
    const digest = digestReview('x', reviewed, 'w');
    expect(digest.errors).toMatchObject([{ san: 'g4', tag: 'allowed-mate', classification: 'blunder' }]);
    expect(digest.phases.opening).toEqual({ moves: 2, errors: 1 });
    expect(digest.speeds.map((speed) => speed.errors)).toEqual([0, 0, 1, 0]);
    expect(errorBreakdown([digest, digest])).toMatchObject([{ tag: 'allowed-mate', count: 2, games: 2 }]);
    expect(weakThemes([digest], [])).toEqual(['mateIn1']);
  });

  it('drills the pattern that cost the most, and never tactics for drifting', () => {
    expect(drillTheme('missed-tactic', [{ theme: 'mix', loss: 60 }, { theme: 'pin', loss: 10 }, { theme: 'fork', loss: 15 }, { theme: 'pin', loss: 12 }])).toBe('pin');
    expect(drillTheme('missed-tactic', [{ theme: 'mix', loss: 60 }])).toBe('mix');
    expect(drillTheme('positional', [{ theme: 'mix', loss: 60 }])).toBeNull();
    expect(drillTheme('positional', [{ theme: 'mix', loss: 60 }, { theme: 'rookEndgame', loss: 10 }])).toBe('rookEndgame');
  });
});

describe('library', () => {
  const months = ['2026/10', '2026/11', '2026/12'];
  const requested: string[] = [];
  const respond = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
  let failing = '';

  beforeEach(() => {
    requested.length = 0;
    failing = '';
    library.set({ username: '', games: [], digests: {}, history: {}, ratings: {}, syncing: false, syncError: null });
    vi.stubGlobal('fetch', async (url: string) => {
      const month = url.match(/games\/(\d+\/\d+)$/)?.[1];
      if (url.endsWith('/archives')) return respond({ archives: months.map((name) => `https://api.chess.com/pub/player/x/games/${name}`) });
      if (!month) return respond({});
      requested.push(month);
      if (month === failing) throw new TypeError('offline');
      return respond({ games: [{ ...archived, url: `https://www.chess.com/game/live/${month.replace('/', '')}` }] });
    });
  });

  it('fetches the whole history even when a game was imported first', async () => {
    await importGame(pgn, 'https://www.chess.com/game/live/777');
    setUsername('ruari8');
    await syncGames({ force: true });
    expect(requested).toEqual(['2026/12', '2026/11', '2026/10']);
    requested.length = 0;
    await syncGames({ force: true });
    expect(requested).toEqual(['2026/12']);
  });

  it('starts the history again after a sync that broke off', async () => {
    failing = '2026/11';
    setUsername('ruari8');
    await syncGames({ force: true });
    expect(library.get().syncError).toBeTruthy();
    failing = '';
    await syncGames({ force: true });
    expect(library.get().games).toHaveLength(3);
    expect(library.get().history.ruari8).toEqual({ through: '2026/12', older: [] });
  });

  it('drops the old analysis when a game comes back with other moves', async () => {
    const source = 'https://www.chess.com/game/live/888';
    await importGame('1. f3 e5 *', source);
    addDigest(digestReview('888', [], 'w'));
    const longer = '1. d4 d5 2. c4 e6 3. Nc3 Nf6 *';
    await importGame(longer, source);
    expect(library.get().games[0].pgn).toBe(longer);
    expect(library.get().digests).toEqual({});
  });

  it('has the analysis redone when only the clocks are new', () => {
    const outdated = vi.fn();
    onOutdated(outdated);
    const game = gameFromPgn('1. e4 e5 *', { id: 'a', username: '' });
    addGames([game]);
    addDigest(digestReview('a', [], null));
    addGames([{ ...game, pgn: '1. e4 {[%clk 0:09:59]} 1... e5 {[%clk 0:09:58]} *' }]);
    expect(library.get().digests.a).toBeUndefined();
    expect(outdated).toHaveBeenCalledWith(['a']);
    onOutdated(() => undefined);
  });

  it('sees games from the side of whoever is signed in', () => {
    setUsername('ruari8');
    addGames([toGame(archived, 'ruari8')!]);
    addDigest(digestReview('123456', [], 'b'));
    setUsername('someone');
    expect(library.get().games[0].you).toBe('w');
    expect(library.get().digests).toEqual({});
    setUsername('nobody');
    expect(library.get().games[0].you).toBeNull();
  });

  it('shares a card between games with the same mistake', () => {
    const played = parsePgn('1. f3 e5 2. g4 Qh4#').moves[2];
    const line = (value: number, best: string, type: 'cp' | 'mate' = 'cp') => ({ fen: '', depth: 12, bestMove: best, lines: [{ depth: 12, pv: [best], score: { type, value } }] });
    const mistake = reviewMove({ ply: 3, move: played, before: line(-70, 'b1c3'), after: line(1, 'd8h4', 'mate') });
    const card = () => Object.values(cardStore.get().cards)[0] as Extract<Card, { kind: 'mistake' }> | undefined;
    const from = () => card()?.sources.map((source) => source.gameId);
    const [older, newer] = ['a', 'b'].map((id, index): Game => ({ ...gameFromPgn('1. f3 e5 2. g4 Qh4# 0-1', { id, username: '' }), you: 'w', endTime: index }));
    cardStore.set({ cards: {} });
    addGames([older, newer]);
    addMistakes(older, [mistake]);
    answerCard(card()!.id, true);
    addMistakes(newer, [mistake]);
    expect([card()!.box, from()]).toEqual([0, ['b', 'a']]);

    answerCard(card()!.id, true);
    addMistakes(older, [{ ...mistake, clock: 5 }]);
    expect([card()!.box, from()]).toEqual([1, ['b', 'a']]);
    setGameSide('a', 'b');
    expect([card()!.box, from()]).toEqual([1, ['b']]);
    setGameSide('b', 'b');
    expect(card()).toBeUndefined();
  });

  it('only keeps the practice cards that still match the game', () => {
    const played = parsePgn('1. f3 e5 2. g4 Qh4#').moves[2];
    const line = (value: number, best: string, type: 'cp' | 'mate' = 'cp') => ({ fen: '', depth: 12, bestMove: best, lines: [{ depth: 12, pv: [best], score: { type, value } }] });
    const mistake = reviewMove({ ply: 3, move: played, before: line(-70, 'b1c3'), after: line(1, 'd8h4', 'mate') });
    const cards = () => Object.keys(cardStore.get().cards).length;
    const start = () => {
      cardStore.set({ cards: {} });
      const game: Game = { ...gameFromPgn('1. f3 e5 2. g4 Qh4# 0-1', { id: 'c', username: '' }), you: 'w' };
      library.set({ games: [] });
      addGames([game]);
      addMistakes(game, [mistake]);
      expect(cards()).toBe(1);
      return game;
    };

    const game = start();
    addGames([{ ...game, pgn: '1. f3 {[%clk 0:09:59]} e5 2. g4 Qh4# 0-1' }]);
    setGameSide('c', null);
    expect(cards()).toBe(1);
    setGameSide('c', 'b');
    expect(cards()).toBe(0);
    addGames([{ ...start(), pgn: '1. f3 e5 2. Nh3 d5 *' }]);
    expect(cards()).toBe(0);
  });

  it('keeps two games apart when only the players differ', async () => {
    const first = await importGame('[White "A"]\n[Black "B"]\n\n1. e4 e5 *');
    const second = await importGame('[White "C"]\n[Black "D"]\n\n1. e4 e5 *');
    expect(first).not.toBe(second);
    expect(movesKey('[White "A"]\n\n1. e4 e5 *')).toBe(movesKey('1.e4 {hi} 1...e5 1/2-1/2'));
  });
});

describe('backup', () => {
  const tables = { games: [], digests: [], cards: [], days: [], attempts: [], kv: [] };
  const file = (data: unknown) => JSON.stringify({ app: 'chess-feedback', version: 1, username: 'x', data });

  it('accepts a complete backup', () => {
    expect(readBackup(file({ ...tables, kv: [{ key: 'a', value: 1 }] }))).toEqual({ username: 'x', data: { ...tables, kv: [{ key: 'a', value: 1 }] } });
  });

  it.each([
    ['not json', 'nope'],
    ['another file', '{"a":1}'],
    ['null', 'null'],
    ['a missing table', file({ games: [] })],
    ['a row without its key', file({ ...tables, games: [{ pgn: 'x' }] })],
    ['an unknown workload', file({ ...tables, kv: [{ key: 'workload', value: 'extreme' }] })],
    ['a broken puzzle set', file({ ...tables, kv: [{ key: 'puzzleSet', value: { puzzles: [] } }] })],
    ['a review summary without its time groups', file({ ...tables, digests: [{ ...digestReview('x', [], 'w'), speeds: [] }] })],
    ['a mistake without its game', file({ ...tables, cards: [{ id: 'm', kind: 'mistake', box: 0, due: 0, added: 0, reps: 0 }] })],
    ['a row that is not an object', file({ ...tables, days: [null] })],
  ])('refuses %s', (_, text) => {
    expect(() => readBackup(text)).toThrow(/backup/);
  });
});
