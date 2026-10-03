// Builds public/openings.json from the lichess chess-openings TSVs in data/openings (CC0).
// Each key is a position (FEN without the move counters). The value is
// [eco, name, lines, exact]:
// - eco/name: the opening the position belongs to. Positions that only appear
//   inside longer lines borrow the name of the shortest line through them.
// - lines: how many named lines pass through the position, a rough
//   "how mainline is this" score used to rank book continuations.
// - exact: 1 when a named line ends exactly here.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { Chess } from 'chess.js';

const dataDir = new URL('../data/openings/', import.meta.url);
const outFile = new URL('../public/openings.json', import.meta.url);

const lines = readdirSync(dataDir)
  .filter((name) => name.endsWith('.tsv'))
  .sort()
  .flatMap((file) => readFileSync(new URL(file, dataDir), 'utf8').trim().split('\n').slice(1))
  .map((row) => {
    const [eco, name, pgn] = row.split('\t');
    const game = new Chess();
    game.loadPgn(pgn);
    const replay = new Chess();
    const keys = game.history().map((move) => {
      replay.move(move);
      return positionKey(replay.fen());
    });
    return { eco, name, keys };
  })
  // Shorter lines first, so a position's name comes from the most general line.
  .sort((a, b) => a.keys.length - b.keys.length);

const positions = new Map();

for (const { eco, name, keys } of lines) {
  new Set(keys).forEach((key) => {
    const entry = positions.get(key) ?? [eco, name, 0, 0];
    entry[2] += 1;
    positions.set(key, entry);
  });

  const final = positions.get(keys.at(-1));
  if (!final[3]) {
    final[0] = eco;
    final[1] = name;
    final[3] = 1;
  }
}

function positionKey(fen) {
  return fen.split(' ').slice(0, 4).join(' ');
}

writeFileSync(outFile, JSON.stringify(Object.fromEntries(positions)));
console.log(`openings.json: ${positions.size} positions`);
