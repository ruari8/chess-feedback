/** Everything lives in this browser's IndexedDB. There is no server. */
const databaseName = 'chess-feedback';
const tables = {
  games: 'id',
  reviews: 'gameId',
  digests: 'gameId',
  cards: 'id',
  days: 'date',
  attempts: 'at',
  kv: 'key',
} as const;

export type Table = keyof typeof tables;
export const tableNames = Object.keys(tables) as Table[];

let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => {
      for (const table of tableNames) request.result.createObjectStore(table, { keyPath: tables[table] });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      opening = null;
      reject(request.error ?? new Error('Could not open storage.'));
    };
  });
  return opening;
}

const settled = (transaction: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });

const answered = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

export async function readAll<T>(table: Table): Promise<T[]> {
  const db = await open();
  return answered(db.transaction(table).objectStore(table).getAll() as IDBRequest<T[]>);
}

export async function readOne<T>(table: Table, key: string): Promise<T | undefined> {
  const db = await open();
  return answered(db.transaction(table).objectStore(table).get(key) as IDBRequest<T | undefined>);
}

export async function writeAll(table: Table, rows: unknown[]): Promise<void> {
  if (rows.length === 0) return;
  const db = await open();
  const transaction = db.transaction(table, 'readwrite');
  const store = transaction.objectStore(table);
  rows.forEach((row) => store.put(row));
  await settled(transaction);
}

type Change = { table: Table; rows: unknown[] } | { table: Table; removed: string[] };
type Message = Change | 'restored';

/** Keeps open tabs in step. The extension opens a new one per game, so having several is normal. */
const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(databaseName);
const followers = new Map<Table, { merge: (rows: never[]) => unknown; drop?: (keys: string[]) => unknown }>();
channel?.addEventListener('message', ({ data }: MessageEvent<Message>) => {
  // Everything in memory is out of date once a backup has replaced it.
  if (data === 'restored') {
    replaced = true;
    window.location.reload();
  } else if ('removed' in data) followers.get(data.table)?.drop?.(data.removed);
  else followers.get(data.table)?.merge(data.rows as never[]);
});
/** Set while a backup takes over, so work still under way can't write old data on top of it. */
let replaced = false;
const tell = (message: Message) => channel?.postMessage(message);

/** Calls back with rows another tab has saved, to merge into this tab's copy, or with the keys of rows it removed. */
export function follow<T>(table: Table, merge: (rows: T[]) => unknown, drop?: (keys: string[]) => unknown): void {
  followers.set(table, { merge, drop });
}

const keyFollowers = new Map<string, (value: never) => void>();
follow<{ key: string; value: never }>('kv', (rows) => rows.forEach(({ key, value }) => keyFollowers.get(key)?.(value)));
export function followKey<T>(key: string, merge: (value: T) => void): void {
  keyFollowers.set(key, merge);
}

/** Saves without holding up the interface. The in-memory copy is already up to date. */
export function save(table: Table, ...rows: unknown[]): void {
  if (rows.length === 0 || replaced) return;
  tell({ table, rows });
  writeAll(table, rows).catch((error: unknown) => console.error(`Could not save to ${table}.`, error));
}

export function remove(table: Table, keys: string[]): void {
  if (keys.length === 0 || replaced) return;
  tell({ table, removed: keys });
  open()
    .then((db) => {
      const transaction = db.transaction(table, 'readwrite');
      keys.forEach((key) => transaction.objectStore(table).delete(key));
      return settled(transaction);
    })
    .catch((error: unknown) => console.error(`Could not delete from ${table}.`, error));
}

export async function readKey<T>(key: string): Promise<T | undefined> {
  return (await readOne<{ key: string; value: T }>('kv', key))?.value;
}

export const saveKey = (key: string, value: unknown) => save('kv', { key, value });

/** Replaces the contents of every table named in the backup, all or nothing. Reload once it's done. */
export async function restoreTables(data: Partial<Record<Table, unknown[]>>): Promise<void> {
  const db = await open();
  const names = tableNames.filter((table) => Array.isArray(data[table]));
  if (names.length === 0) return;
  replaced = true;
  const transaction = db.transaction(names, 'readwrite');
  const done = settled(transaction);
  try {
    for (const table of names) {
      const store = transaction.objectStore(table);
      store.clear();
      data[table]!.forEach((row) => store.put(row));
    }
  } catch (error) {
    // Without this the clear would still go through and take the existing data with it.
    transaction.abort();
    await done.catch(() => undefined);
    replaced = false;
    throw error;
  }
  await done.catch((error: unknown) => {
    replaced = false;
    throw error;
  });
}

/** Makes the other tabs start again from the restored data. */
export const announceRestore = () => tell('restored');
