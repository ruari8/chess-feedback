import { errorTags } from '../chess/coach';
import { workloads } from '../training/plan';
import { announceRestore, readAll, restoreTables, tableNames, type Table } from './db';
import { speedLabels } from './digest';
import { rememberUsername } from './library';

type Tables = Partial<Record<Table, unknown[]>>;
type Backup = { app: 'chess-feedback'; version: 1; savedAt: string; username: string; data: Tables };

/** Reviews are left out: they're large, and opening a game brings its review back. */
const saved = tableNames.filter((table) => table !== 'reviews');

type Kind = 'string' | 'number' | 'array' | 'object';
/** The fields the app can't run without. Anything missing one of these would break a page later on. */
const required: Partial<Record<Table, Record<string, Kind>>> = {
  games: { id: 'string', pgn: 'string', white: 'string', black: 'string', result: 'string', endTime: 'number' },
  digests: { gameId: 'string', accuracy: 'object', counts: 'object', errors: 'array', phases: 'object', speeds: 'array' },
  cards: { id: 'string', kind: 'string', box: 'number', due: 'number', added: 'number', reps: 'number' },
  days: { date: 'string', reviews: 'array', mistakes: 'number', puzzles: 'number', done: 'array' },
  attempts: { at: 'number', id: 'string', rating: 'number', themes: 'array', mode: 'string' },
  kv: { key: 'string' },
};

type Row = Record<string, unknown>;
const isPuzzle = (value: unknown) =>
  Array.isArray(value) && value.slice(0, 3).every((part) => typeof part === 'string') && isNumber(value[3]) && Array.isArray(value[4]);
const isNumber = (value: unknown) => typeof value === 'number' && Number.isFinite(value);
const isTally = (value: unknown) => fits(value, { moves: 'number', errors: 'number' });

/** Settings by key. Ones this version doesn't know are left alone. */
const settings: Record<string, (value: unknown) => boolean> = {
  workload: (value) => typeof value === 'string' && Object.hasOwn(workloads, value),
  puzzleRating: isNumber,
  clockBest: isNumber,
  ratings: (value) => kindOf(value) === 'object' && Object.values(value as Row).every((rating) => rating === undefined || isNumber(rating)),
  history: (value) => kindOf(value) === 'object' && Object.values(value as Row).every((past) => fits(past, { through: 'string', older: 'array' })),
  puzzleSet: (value) =>
    fits(value, { puzzles: 'array', index: 'number', correct: 'number', ms: 'number', passes: 'array' }) &&
    ((value as Row).puzzles as unknown[]).every(isPuzzle) &&
    Array.from((value as Row).puzzles as unknown[]).at((value as Row).index as number) !== undefined &&
    ((value as Row).passes as unknown[]).every((pass) => fits(pass, { at: 'number', correct: 'number', ms: 'number' })),
};

const move = { ply: 'number', color: 'string', san: 'string', uci: 'string', before: 'string', after: 'string', bestUci: 'string', bestSan: 'string', bestPv: 'array', replyPv: 'array', winBefore: 'number', winAfter: 'number', classification: 'string' } as const;
const source = { gameId: 'string', opponent: 'string', playedAt: 'number', move: 'object', tag: 'string', theme: 'string' } as const;
const isSource = (value: unknown) => fits(value, source) && Object.hasOwn(errorTags, (value as Row).tag as string) && fits((value as Row).move, move);

/** What depends on the contents of a row. */
const details: Partial<Record<Table, (row: Row) => boolean>> = {
  cards: (card) =>
    card.kind === 'puzzle' ? isPuzzle(card.puzzle) : card.kind === 'mistake' && Array.isArray(card.sources) && card.sources.length > 0 && card.sources.every(isSource),
  digests: ({ errors, phases, speeds }) =>
    (errors as unknown[]).every((error) => fits(error, { ply: 'number', tag: 'string', loss: 'number' }) && Object.hasOwn(errorTags, (error as Row).tag as string)) &&
    ['opening', 'middlegame', 'endgame'].every((phase) => isTally((phases as Row)[phase])) &&
    (speeds as unknown[]).length === speedLabels.length &&
    (speeds as unknown[]).every(isTally),
  kv: ({ key, value }) => (Object.hasOwn(settings, key as string) ? settings[key as string](value) : true),
};

export async function createBackup(username: string): Promise<Blob> {
  const rows = await Promise.all(saved.map(async (table) => [table, await readAll(table)] as const));
  const backup: Backup = { app: 'chess-feedback', version: 1, savedAt: new Date().toISOString(), username, data: Object.fromEntries(rows) };
  return new Blob([JSON.stringify(backup)], { type: 'application/json' });
}

/** The page has to be loaded again afterwards, because everything in memory is from before. */
export async function restoreBackup(file: File): Promise<void> {
  const { data, username } = readBackup(await file.text());
  await restoreTables(data);
  rememberUsername(username);
  announceRestore();
}

/** Checks everything before a single row is replaced. */
export function readBackup(text: string): { data: Tables; username: string } {
  let backup: Partial<Backup> | null;
  try {
    backup = JSON.parse(text) as Partial<Backup> | null;
  } catch {
    backup = null;
  }
  if (backup?.app !== 'chess-feedback' || backup.version !== 1 || kindOf(backup.data) !== 'object') {
    throw new Error("That file isn't a Chess Feedback backup.");
  }

  const data: Tables = {};
  for (const table of saved) {
    const rows = backup.data![table];
    if (!Array.isArray(rows) || !rows.every((row) => fits(row, required[table]!) && (details[table]?.(row as Row) ?? true))) {
      throw new Error('That backup is damaged, so nothing was changed.');
    }
    data[table] = rows;
  }
  return { data, username: typeof backup.username === 'string' ? backup.username : '' };
}

const kindOf = (value: unknown) => (Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value);

function fits(row: unknown, fields: Record<string, Kind>): boolean {
  if (kindOf(row) !== 'object') return false;
  return Object.entries(fields).every(([name, kind]) => {
    const value = (row as Record<string, unknown>)[name];
    return kindOf(value) === kind && !Number.isNaN(value);
  });
}
