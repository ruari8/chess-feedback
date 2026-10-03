export type LineMove = { san: string; uci: string; fen: string };

export type Exploration = {
  /** Game ply the line branches from: the board showed the position after this many moves. */
  originPly: number;
  startFen: string;
  moves: LineMove[];
  /** 0 shows startFen, n shows the position after moves[n - 1]. */
  cursor: number;
};

export function explorationFen(exploration: Exploration): string {
  return exploration.cursor === 0
    ? exploration.startFen
    : exploration.moves[exploration.cursor - 1].fen;
}
