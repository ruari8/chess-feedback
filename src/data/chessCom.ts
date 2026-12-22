import { parseHeaders, type Game } from './game';

/** Reads the public Chess.com archives. No login, and nothing is sent except the username. */
const api = 'https://api.chess.com/pub/player';

type ArchivedPlayer = { username: string; rating: number; result: string };
export type ArchivedGame = {
  url: string;
  pgn?: string;
  end_time: number;
  time_class: string;
  time_control: string;
  rules: string;
  eco?: string;
  white: ArchivedPlayer;
  black: ArchivedPlayer;
};

export type Ratings = Partial<Record<'rapid' | 'blitz' | 'bullet', number>>;

export const normalizeUsername = (value: string) => value.trim().replace(/^@/, '').toLowerCase();

export function chessComGameId(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const { hostname, pathname, searchParams } = new URL(url.trim());
    if (!/(^|\.)chess\.com$/i.test(hostname)) return null;
    return pathname.match(/\/(?:live|daily|computer|analysis|game)\/(\d+)(?![\w-])/)?.[1] ?? searchParams.get('game');
  } catch {
    return null;
  }
}

async function request<T>(path: string): Promise<T | null> {
  let response: Response;
  try {
    response = await fetch(`${api}/${path}`);
  } catch {
    throw new Error("Couldn't reach Chess.com. Check your connection and try again.");
  }
  if (response.status === 404) return null;
  if (response.status === 429) throw new Error('Chess.com is limiting requests. Wait a minute and try again.');
  if (!response.ok) throw new Error(`Chess.com returned an error (${response.status}). Try again in a bit.`);
  return response.json() as Promise<T>;
}

/** Months that have games, newest first, as "2026/12". */
export async function fetchMonths(username: string): Promise<string[]> {
  const result = await request<{ archives: string[] }>(`${encodeURIComponent(username)}/games/archives`);
  if (!result) throw new Error(`There's no Chess.com player called "${username}".`);
  return result.archives.map((url) => url.split('/').slice(-2).join('/')).reverse();
}

export async function fetchMonth(username: string, month: string): Promise<Game[]> {
  const result = await request<{ games: ArchivedGame[] }>(`${encodeURIComponent(username)}/games/${month}`);
  return (result?.games ?? []).flatMap((game) => toGame(game, username) ?? []);
}

export async function fetchRatings(username: string): Promise<Ratings> {
  const stats = await request<Record<string, { last?: { rating?: number } }>>(`${encodeURIComponent(username)}/stats`);
  return {
    rapid: stats?.chess_rapid?.last?.rating,
    blitz: stats?.chess_blitz?.last?.rating,
    bullet: stats?.chess_bullet?.last?.rating,
  };
}

export function toGame(game: ArchivedGame, username: string): Game | null {
  if (!game.pgn || game.rules !== 'chess') return null;
  const headers = parseHeaders(game.pgn);
  const you = normalizeUsername(game.white.username) === username ? 'w' : 'b';
  // One side always has the reason ("resigned", "timeout"); the winner's says "win". Draws share it.
  const ending = game.white.result === 'win' ? game.black.result : game.white.result;
  return {
    id: chessComGameId(game.url) ?? game.url,
    url: game.url,
    pgn: game.pgn,
    white: game.white.username,
    black: game.black.username,
    whiteElo: game.white.rating,
    blackElo: game.black.rating,
    result: headers.Result ?? '*',
    ending,
    timeClass: game.time_class,
    timeControl: game.time_control,
    endTime: game.end_time * 1000,
    you,
    opening: headers.ECOUrl ?? game.eco,
  };
}
