import { follow, followKey, readAll, readKey, save, saveKey } from '../data/db';
import { createStore } from '../data/store';
import { cardStore, dueCards, startOfDay } from './cards';

export type Task = 'reviews' | 'mistakes' | 'puzzles';

export type Day = {
  /** "2026-12-22", in local time. */
  date: string;
  /** Ids of games gone through that day. */
  reviews: string[];
  mistakes: number;
  puzzles: number;
  /** Goals finished that day. Kept, because the goals can change later. */
  done: Task[];
};

export type Workload = 'light' | 'standard' | 'mamba';

export const workloads: Record<Workload, { label: string; goals: Record<Task, number> }> = {
  light: { label: 'Light', goals: { reviews: 1, mistakes: 5, puzzles: 10 } },
  standard: { label: 'Standard', goals: { reviews: 1, mistakes: 8, puzzles: 20 } },
  mamba: { label: 'Mamba', goals: { reviews: 2, mistakes: 15, puzzles: 40 } },
};

export const planStore = createStore<{ days: Record<string, Day>; workload: Workload }>({ days: {}, workload: 'standard' });

follow<Day>('days', (rows) => planStore.set({ days: { ...planStore.get().days, ...Object.fromEntries(rows.map((day) => [day.date, day])) } }));
followKey<Workload>('workload', (workload) => planStore.set({ workload }));

export async function loadPlan(): Promise<void> {
  const [days, workload] = await Promise.all([readAll<Day>('days'), readKey<Workload>('workload')]);
  planStore.set({ days: Object.fromEntries(days.map((day) => [day.date, day])), workload: workload && workload in workloads ? workload : 'standard' });
}

export function setWorkload(workload: Workload): void {
  planStore.set({ workload });
  saveKey('workload', workload);
}

export function dateKey(time: number): string {
  const date = new Date(time);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export const emptyDay = (date: string): Day => ({ date, reviews: [], mistakes: 0, puzzles: 0, done: [] });

export function recordWork(work: { review: string } | { mistakes: number } | { puzzles: number }): void {
  const { days, workload } = planStore.get();
  const now = Date.now();
  const date = dateKey(now);
  const day = days[date] ?? emptyDay(date);
  if ('review' in work && day.reviews.includes(work.review)) return;

  const next: Day = {
    ...day,
    reviews: 'review' in work ? [...day.reviews, work.review] : day.reviews,
    mistakes: day.mistakes + ('mistakes' in work ? work.mistakes : 0),
    puzzles: day.puzzles + ('puzzles' in work ? work.puzzles : 0),
  };
  const { goals } = workloads[workload];
  const reviews = next.reviews.length >= goals.reviews;
  const puzzles = next.puzzles >= goals.puzzles;
  // With no mistakes left to practise, the other two are enough for a full day.
  const cleared = (next.mistakes > 0 || (reviews && puzzles)) && dueCards(cardStore.get().cards, now).length === 0;
  const reached: Record<Task, boolean> = { reviews, mistakes: next.mistakes >= goals.mistakes || cleared, puzzles };
  next.done = (Object.keys(reached) as Task[]).filter((task) => reached[task] || day.done.includes(task));
  planStore.set({ days: { ...days, [date]: next } });
  save('days', next);
}

const dayMs = 86_400_000;

/** Days in a row with at least one goal finished. Today only counts once it's done, but doesn't break the run. */
export function streak(days: Record<string, Day>, now: number): number {
  let count = 0;
  const cursor = new Date(startOfDay(now));
  if ((days[dateKey(cursor.getTime())]?.done.length ?? 0) === 0) cursor.setDate(cursor.getDate() - 1);
  while ((days[dateKey(cursor.getTime())]?.done.length ?? 0) > 0) {
    count += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return count;
}

export type BoardDay = { date: string; time: number; level: number; state: 'past' | 'today' | 'future' };

/** 64 days as a chessboard, starting from your first training day. A new board begins when one is full. */
export function trainingBoard(days: Record<string, Day>, now: number): { number: number; squares: BoardDay[] } {
  const today = startOfDay(now);
  const first = Object.keys(days).sort()[0];
  const start = first ? startOfDay(new Date(`${first}T00:00:00`).getTime()) : today;
  // Rounding absorbs the hour that daylight saving adds or removes.
  const elapsed = Math.max(0, Math.round((today - start) / dayMs));
  const board = Math.floor(elapsed / 64);

  const squares = Array.from({ length: 64 }, (_, index): BoardDay => {
    const date = new Date(start);
    date.setDate(date.getDate() + board * 64 + index);
    const offset = board * 64 + index - elapsed;
    const key = dateKey(date.getTime());
    return { date: key, time: date.getTime(), level: days[key]?.done.length ?? 0, state: offset < 0 ? 'past' : offset === 0 ? 'today' : 'future' };
  });
  return { number: board + 1, squares };
}
