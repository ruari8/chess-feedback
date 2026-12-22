import { readLine } from './tactics';

export type LineMove = { san: string; uci: string; fen: string };

/** A line being explored on the board, branching off a game position. */
export type Line = {
  startFen: string;
  moves: LineMove[];
  /** 0 shows startFen, n shows the position after moves[n - 1]. */
  cursor: number;
};

export const lineFen = (line: Line) => (line.cursor === 0 ? line.startFen : line.moves[line.cursor - 1].fen);

export function lineFrom(startFen: string, ucis: string[], cursor = 1): Line {
  const moves = readLine(startFen, ucis).map(({ san, uci, fen }) => ({ san, uci, fen }));
  return { startFen, moves, cursor: Math.min(cursor, moves.length) };
}

/** Plays a move at the cursor. Following the line keeps the rest of it; anything else starts a new branch. */
export function extendLine(line: Line, uci: string): Line {
  if (line.moves[line.cursor]?.uci === uci) return { ...line, cursor: line.cursor + 1 };
  const [added] = readLine(lineFen(line), [uci]);
  if (!added) return line;
  return {
    ...line,
    moves: [...line.moves.slice(0, line.cursor), { san: added.san, uci, fen: added.fen }],
    cursor: line.cursor + 1,
  };
}
