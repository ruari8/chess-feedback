import { readFileSync, readdirSync } from 'node:fs';
import { Chess } from 'chess.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../data/db', () => ({ follow: vi.fn(), followKey: vi.fn(), remove: vi.fn(), save: vi.fn(), saveKey: vi.fn(), readAll: async () => [], readKey: async () => undefined, readOne: async () => undefined }));

import { cardStore, dueCards, intervals, isLearned, schedule, startOfDay, type Card } from './cards';
import { dateKey, planStore, recordWork, streak, trainingBoard, workloads, type Day } from './plan';
import { nextRating, themeStats, type Attempt, type Puzzle } from './puzzles';
import { themes } from './themes';

const noon = new Date(2026, 11, 22, 12).getTime();
const daysLater = (count: number) => new Date(2026, 11, 22 + count).getTime();
const puzzle: Puzzle = ['x', new Chess().fen(), 'e2e4 e7e5', 1000, [0]];
const puzzleCard = (id: string, changes: Partial<Card> = {}) => ({ id, kind: 'puzzle', puzzle, box: 0, due: startOfDay(noon), added: noon, reps: 0, ...changes }) as Card;
const day = (date: string, done: Day['done']): Day => ({ date, reviews: [], mistakes: 0, puzzles: 0, done });

describe('spaced repetition', () => {
  it('comes back at growing intervals until it is learned', () => {
    let card = { box: 0, due: startOfDay(noon), reps: 0 };
    for (const [index, days] of intervals.entries()) {
      expect(isLearned(card)).toBe(false);
      card = schedule(card, true, noon);
      expect(card.box).toBe(index + 1);
      expect(card.due).toBe(daysLater(days));
    }
    expect(isLearned(card)).toBe(false);
    expect(isLearned(schedule(card, true, noon))).toBe(true);
  });

  it('starts over tomorrow after a miss', () => {
    expect(schedule({ box: 3, due: 0, reps: 7 }, false, noon)).toEqual({ box: 0, due: daysLater(1), reps: 8 });
  });

  it('only offers cards that are due and not learned', () => {
    const cards = { a: puzzleCard('a'), b: puzzleCard('b', { due: daysLater(1) }), c: puzzleCard('c', { box: intervals.length + 1 }) };
    expect(dueCards(cards, noon).map((card) => card.id)).toEqual(['a']);
  });
});

describe('daily plan', () => {
  const { goals } = workloads.light;
  const today = () => planStore.get().days[dateKey(Date.now())];
  const solve = (count: number) => Array.from({ length: count }, () => recordWork({ puzzles: 1 }));

  beforeEach(() => {
    planStore.set({ days: {}, workload: 'light' });
    cardStore.set({ cards: {} });
  });

  it('counts a game once however often it is opened', () => {
    recordWork({ review: 'one' });
    recordWork({ review: 'one' });
    expect(today().reviews).toEqual(['one']);
    expect(today().done).toEqual(['reviews']);
  });

  it('gives a full day when there were no mistakes to practise', () => {
    recordWork({ review: 'one' });
    solve(goals.puzzles - 1);
    expect(today().done).toEqual(['reviews']);
    solve(1);
    expect(today().done).toHaveLength(3);
  });

  it('holds back the full day while mistakes are waiting', () => {
    cardStore.set({ cards: { a: puzzleCard('a', { due: 0 }) } });
    recordWork({ review: 'one' });
    solve(goals.puzzles);
    expect(today().done).toEqual(['reviews', 'puzzles']);
  });

  it('finishes the mistakes once none are due, but not by being shown every answer', () => {
    recordWork({ mistakes: 0 });
    expect(today().done).toEqual([]);
    recordWork({ mistakes: 1 });
    expect(today().done).toEqual(['mistakes']);
  });

  it('keeps a run alive until the end of today, and ends it on a missed day', () => {
    const days = { '2026-12-20': day('2026-12-20', ['puzzles']), '2026-12-21': day('2026-12-21', ['reviews']) };
    expect(streak(days, noon)).toBe(2);
    expect(streak({ ...days, '2026-12-22': day('2026-12-22', ['puzzles']) }, noon)).toBe(3);
    expect(streak(days, daysLater(1))).toBe(0);
  });

  it('starts a second board after 64 days', () => {
    const start = new Date(2026, 11, 22 - 64);
    const board = trainingBoard({ [dateKey(start.getTime())]: day(dateKey(start.getTime()), ['puzzles']) }, noon);
    expect(board.number).toBe(2);
    expect(board.squares).toHaveLength(64);
    expect(board.squares[0]).toMatchObject({ date: '2026-12-22', state: 'today' });
    expect(new Set(board.squares.map((square) => square.date)).size).toBe(64);
  });
});

describe('puzzles', () => {
  it('moves the rating with the result, and less for an expected one', () => {
    expect(nextRating(1200, 1200, true, 0)).toBe(1230);
    expect(nextRating(1200, 1200, false, 0)).toBe(1170);
    expect(nextRating(1200, 800, true, 0) - 1200).toBeLessThan(10);
    expect(nextRating(1200, 1200, true, 100)).toBe(1210);
  });

  it('measures each theme over recent attempts', () => {
    const attempts = [true, true, false, false].map((correct, at): Attempt => ({ at, id: String(at), rating: 1000, themes: [1], correct, ms: 1, mode: 'mix' }));
    expect(themeStats(attempts, 2)).toEqual([{ key: themes[1].key, attempts: 2, accuracy: 0 }]);
  });

  it('ships puzzles that can be played through, in every rating band', () => {
    const files = readdirSync('public/puzzle-data');
    expect(files).toHaveLength(16);
    for (const file of files) {
      const band = Number.parseInt(file);
      const puzzles = JSON.parse(readFileSync(`public/puzzle-data/${file}`, 'utf8')) as Puzzle[];
      expect(puzzles.length).toBeGreaterThan(40);
      for (const [index, [id, fen, moves, rating, indexes]] of puzzles.entries()) {
        expect(rating >= band && rating < band + 100, id).toBe(true);
        expect(indexes.length > 0 && indexes.every((theme) => themes[theme]), id).toBe(true);
        if (index % 10) continue;
        const chess = new Chess(fen);
        const line = moves.split(' ');
        expect(line.length % 2, id).toBe(0);
        line.forEach((uci) => chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }));
        const mateTheme = themes.findIndex((theme) => theme.key === `mateIn${line.length / 2}`);
        if (indexes.includes(mateTheme)) expect(chess.isCheckmate(), id).toBe(true);
      }
    }
  });
});
