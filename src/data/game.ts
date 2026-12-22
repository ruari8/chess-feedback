import type { Color } from '../chess/review';

export type Game = {
  id: string;
  url?: string;
  pgn: string;
  white: string;
  black: string;
  whiteElo?: number;
  blackElo?: number;
  /** "1-0", "0-1", "1/2-1/2" or "*". */
  result: string;
  /** Chess.com's word for how it ended: "resigned", "timeout", "checkmated"… */
  ending?: string;
  timeClass?: string;
  timeControl?: string;
  /** When the game finished, in ms. */
  endTime: number;
  /** The side the user played, when known. */
  you: Color | null;
  /** Chess.com opening page URL. */
  opening?: string;
};

export type Outcome = 'win' | 'loss' | 'draw' | 'unknown';

export function outcomeOf(game: Pick<Game, 'result' | 'you'>): Outcome {
  if (game.result === '1/2-1/2') return 'draw';
  if (!game.you || (game.result !== '1-0' && game.result !== '0-1')) return 'unknown';
  return (game.result === '1-0') === (game.you === 'w') ? 'win' : 'loss';
}

export const opponentOf = (game: Game) => (game.you === 'b' ? game.white : game.black);
export const ratingOf = (game: Game, side: 'you' | 'opponent') =>
  (game.you === 'b') === (side === 'you') ? game.blackElo : game.whiteElo;

const endings: Record<string, string> = {
  checkmated: 'by checkmate',
  resigned: 'by resignation',
  timeout: 'on time',
  abandoned: 'by abandonment',
  stalemate: 'by stalemate',
  repetition: 'by repetition',
  insufficient: 'by insufficient material',
  timevsinsufficient: 'on time against bare pieces',
  agreed: 'by agreement',
  '50move': 'by the 50-move rule',
};

export const endingText = (game: Game) => (game.ending ? (endings[game.ending] ?? '') : '');

/** "Scotch-Game-3...d6" from the Chess.com opening URL becomes "Scotch Game". */
export function openingFamily(url: string | undefined): string | null {
  if (!url) return null;
  const slug = decode(url.split('/').filter(Boolean).at(-1) ?? '');
  const words = slug
    .replace(/-/g, ' ')
    .split(/ \d|\.\.\./)[0]
    .trim()
    // Links drop apostrophes and hyphens.
    .replace(/\b(King|Queen|Bishop|Petrov|Alekhine|Bird|Philidor|Greco|Nimzowitsch|Owen|Anderssen|Damiano)s\b/g, "$1's")
    .replace(/\b(Caro) (Kann)|\b(Nimzo) (Indian|Larsen)/g, (_, a, b, c, d) => `${a ?? c}-${b ?? d}`);
  return words.match(/^.*?\b(?:Opening|Defense|Game|Gambit|Attack|System)\b/)?.[0] ?? (words || null);
}

/** Broken escapes come back as they are, since the text may be from anywhere. */
export function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** Identifies the moves of a game, ignoring clocks, comments and most headers. */
export function movesKey(pgn: string): string {
  const start = pgn.match(/^\s*\[FEN\s+"([^"]*)"\]/m)?.[1] ?? '';
  const moves = pgn
    .replace(/^\s*\[\w+\s+"[^"]*"\]\s*$/gm, '')
    .replace(/\{[^}]*\}|\$\d+/g, ' ')
    .replace(/\d+\.+/g, ' ')
    .replace(/(1-0|0-1|1\/2-1\/2|\*)\s*$/, '');
  return hashText(`${start} ${moves.split(/\s+/).filter(Boolean).join(' ')}`);
}

/** Reads PGN headers without parsing the moves, which is far quicker for a few hundred games. */
export function parseHeaders(pgn: string): Record<string, string> {
  return Object.fromEntries(Array.from(pgn.matchAll(/^\s*\[(\w+)\s+"([^"]*)"\]/gm), (match) => [match[1], match[2]]));
}

export function gameFromPgn(pgn: string, options: { id: string; url?: string; username: string }): Game {
  const headers = parseHeaders(pgn);
  const is = (name: string | undefined) => Boolean(options.username) && name?.toLowerCase() === options.username;
  const elo = (value: string | undefined) => Number(value) || undefined;
  const termination = headers.Termination?.toLowerCase() ?? '';
  const day = (headers.UTCDate ?? headers.Date ?? '').replace(/\./g, '-');
  const played = Date.parse(`${day}T${headers.UTCTime ?? '12:00:00'}Z`);

  return {
    id: options.id,
    url: options.url,
    pgn,
    white: headers.White ?? 'White',
    black: headers.Black ?? 'Black',
    whiteElo: elo(headers.WhiteElo),
    blackElo: elo(headers.BlackElo),
    result: headers.Result ?? '*',
    ending: Object.entries({
      checkmate: 'checkmated',
      resignation: 'resigned',
      'on time': 'timeout',
      stalemate: 'stalemate',
      repetition: 'repetition',
      agreement: 'agreed',
      abandoned: 'abandoned',
      insufficient: 'insufficient',
    }).find(([word]) => termination.includes(word))?.[1],
    timeClass: timeClassOf(headers.TimeControl),
    timeControl: headers.TimeControl,
    endTime: Number.isFinite(played) ? played : Date.now(),
    you: is(headers.White) ? 'w' : is(headers.Black) ? 'b' : null,
    opening: headers.ECOUrl,
  };
}

function timeClassOf(control: string | undefined): string | undefined {
  const match = control?.match(/^(\d+)(?:\+(\d+))?$/);
  if (!match) return undefined;
  const estimate = Number(match[1]) + 40 * Number(match[2] ?? 0);
  return estimate < 180 ? 'bullet' : estimate < 600 ? 'blitz' : 'rapid';
}

export function hashText(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}
