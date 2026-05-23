export type ChessComImportResult = {
  completionState: 'complete' | 'live' | 'unknown';
  extractionMethod: string;
  pgn: string;
  source: string;
};

export function parseChessComGameUrl(value: string): { gameId: string; source: string } | null {
  const trimmed = value.trim();

  try {
    const url = new URL(trimmed);
    if (!/(^|\.)chess\.com$/i.test(url.hostname)) return null;

    const gameId =
      url.pathname.match(/\/game\/(?:live|daily|computer|analysis)\/(\d+)/)?.[1] ??
      url.pathname.match(/\/analysis\/game\/(?:live|daily|computer)\/(\d+)/)?.[1] ??
      url.searchParams.get('game');

    return gameId ? { gameId, source: url.toString() } : null;
  } catch {
    return null;
  }
}

export async function importChessComGame(params: {
  source: string;
  gameId: string;
  username: string;
}): Promise<ChessComImportResult> {
  const username = normalizeUsername(params.username);
  if (!username) {
    throw new Error('Paste PGN, or enter your Chess.com username to import a game URL.');
  }

  const months = archiveMonths(new Date());

  for (const month of months) {
    const archive = await fetchArchive(username, month.year, month.month);
    const game = archive.games?.find((candidate) => gameMatches(candidate, params.gameId));

    if (game?.pgn) {
      return {
        completionState: pgnIsComplete(game.pgn) ? 'complete' : 'unknown',
        extractionMethod: `Chess.com public archive ${username} ${month.year}/${month.month}`,
        pgn: game.pgn,
        source: game.url ?? params.source,
      };
    }
  }

  throw new Error('That game was not found in the checked Chess.com archives yet.');
}

type ChessComArchive = {
  games?: Array<{
    pgn?: string;
    url?: string;
  }>;
};

async function fetchArchive(
  username: string,
  year: string,
  month: string,
): Promise<ChessComArchive> {
  const response = await fetch(
    `https://api.chess.com/pub/player/${encodeURIComponent(username)}/games/${year}/${month}`,
    { headers: { Accept: 'application/json' } },
  );

  if (response.status === 404) return { games: [] };
  if (!response.ok) {
    throw new Error(`Chess.com archive returned ${response.status}.`);
  }

  return response.json() as Promise<ChessComArchive>;
}

function gameMatches(game: { pgn?: string; url?: string }, gameId: string): boolean {
  const url = String(game.url ?? '');
  const pgn = String(game.pgn ?? '');

  return (
    url.includes(`/${gameId}`) ||
    pgn.includes(`[Link "https://www.chess.com/game/live/${gameId}"]`) ||
    pgn.includes(`[Link "https://www.chess.com/game/daily/${gameId}"]`)
  );
}

function archiveMonths(date: Date): Array<{ year: string; month: string }> {
  const months = [];
  const cursor = new Date(date);

  for (let index = 0; index < 4; index += 1) {
    months.push({
      year: String(cursor.getUTCFullYear()),
      month: String(cursor.getUTCMonth() + 1).padStart(2, '0'),
    });
    cursor.setUTCMonth(cursor.getUTCMonth() - 1);
  }

  return months;
}

function normalizeUsername(value: string): string {
  return value.trim().replace(/^@/, '');
}

function pgnIsComplete(pgn: string): boolean {
  const result = pgn.match(/\[Result\s+"([^"]+)"\]/)?.[1];
  return Boolean(result && result !== '*');
}
