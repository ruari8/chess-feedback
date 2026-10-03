import { Chess, type Move } from 'chess.js';
import { moveToUci, type Color } from './chessReview';

type Entry = [eco: string, name: string, lines: number, exact: 0 | 1];

export type OpeningInfo = {
  eco: string;
  name: string;
  /** How many named lines pass through this position; higher means more mainline. */
  lines: number;
  exact: boolean;
};

export type BookMove = {
  uci: string;
  san: string;
  fen: string;
  opening: OpeningInfo;
};

export type OpeningDecision = {
  ply: number;
  san: string;
  uci: string;
  /** Position before the move. */
  fen: string;
  inBook: boolean;
  alternatives: BookMove[];
};

export type OpeningReport = {
  opening: OpeningInfo | null;
  /** Number of plies from the start that stayed in known theory. */
  bookPlies: number;
  /** The first move that left theory, if the game left it. */
  exit: { ply: number; color: Color; san: string; bookMoves: BookMove[] } | null;
  /** The chosen player's moves while the game was still in theory, plus the move that left it. */
  decisions: OpeningDecision[];
};

const standardStart = new Chess().fen();

export class OpeningBook {
  private readonly positions: Record<string, Entry>;

  constructor(positions: Record<string, Entry>) {
    this.positions = positions;
  }

  lookup(fen: string): OpeningInfo | null {
    const entry = this.positions[positionKey(fen)];
    return entry ? { eco: entry[0], name: entry[1], lines: entry[2], exact: entry[3] === 1 } : null;
  }

  isBook(fen: string): boolean {
    return positionKey(fen) in this.positions;
  }

  /** Known theory moves from this position, most mainline first. */
  continuations(fen: string): BookMove[] {
    const game = new Chess(fen);
    return game
      .moves({ verbose: true })
      .flatMap((move) => {
        const opening = this.lookup(move.after);
        return opening ? [{ uci: moveToUci(move), san: move.san, fen: move.after, opening }] : [];
      })
      .sort((a, b) => b.opening.lines - a.opening.lines);
  }

  report(startingFen: string, moves: Move[], player: Color): OpeningReport | null {
    if (startingFen !== standardStart) return null;

    let opening: OpeningInfo | null = null;
    let bookPlies = 0;

    for (const move of moves) {
      const info = this.lookup(move.after);
      if (!info) break;
      bookPlies += 1;
      // The deepest named position wins, unless its name is just the broader
      // family of what we already have (e.g. "Sicilian Defense" after "Sicilian Defense: Najdorf").
      if (info.exact && !(opening && opening.name.startsWith(info.name))) opening = info;
    }

    const exitMove = moves[bookPlies];
    const exit = exitMove
      ? {
          ply: bookPlies + 1,
          color: exitMove.color,
          san: exitMove.san,
          bookMoves: this.continuations(exitMove.before),
        }
      : null;

    const decisions = moves
      .slice(0, bookPlies + 1)
      .map((move, index) => ({ move, ply: index + 1 }))
      .filter(({ move }) => move.color === player)
      .map(({ move, ply }) => ({
        ply,
        san: move.san,
        uci: moveToUci(move),
        fen: move.before,
        inBook: ply <= bookPlies,
        alternatives: this.continuations(move.before),
      }))
      .filter((decision) => decision.alternatives.length > 0);

    return { opening, bookPlies, exit, decisions };
  }
}

let bookPromise: Promise<OpeningBook> | null = null;

export function loadOpeningBook(): Promise<OpeningBook> {
  bookPromise ??= fetch('/openings.json')
    .then((response) => {
      if (!response.ok) throw new Error(`Opening book returned ${response.status}.`);
      return response.json() as Promise<Record<string, Entry>>;
    })
    .then((positions) => new OpeningBook(positions))
    .catch((error) => {
      bookPromise = null;
      throw error;
    });

  return bookPromise;
}

export function positionKey(fen: string): string {
  return fen.split(' ').slice(0, 4).join(' ');
}
