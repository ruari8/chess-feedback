// Builds public/puzzle-data/<rating band>.json from the Lichess puzzle database (CC0).
//
//   curl -LO https://database.lichess.org/lichess_db_puzzle.csv.zst && zstd -d lichess_db_puzzle.csv.zst
//   node scripts/build-puzzles.mjs lichess_db_puzzle.csv
//
// The file is sorted by random puzzle id, so any prefix of it is a fair sample.
import { createReadStream, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const input = process.argv[2];
if (!input) throw new Error('Usage: node scripts/build-puzzles.mjs <lichess_db_puzzle.csv>');

// Order matters: puzzles store themes as indexes into this list (see src/training/themes.ts).
const themes = [
  'hangingPiece', 'fork', 'pin', 'skewer', 'discoveredAttack', 'mateIn1', 'mateIn2', 'mateIn3',
  'backRankMate', 'trappedPiece', 'deflection', 'capturingDefender', 'sacrifice', 'promotion',
  'defensiveMove', 'exposedKing', 'pawnEndgame', 'rookEndgame', 'intermezzo', 'attraction',
];
const aliases = { discoveredCheck: 'discoveredAttack', doubleCheck: 'discoveredAttack', advancedPawn: 'promotion' };
const [lowest, highest, bandSize] = [600, 2200, 100];
// Most practice happens in the middle bands, so they get more variety.
const quota = (band) => (band >= 800 && band < 1800 ? 80 : 40);

const bands = new Map();
for (let band = lowest; band < highest; band += bandSize) {
  bands.set(band, { puzzles: [], counts: new Array(themes.length).fill(0) });
}

for await (const line of createInterface({ input: createReadStream(input) })) {
  const [id, fen, moves, ratingText, deviation, popularity, plays, tagText] = line.split(',');
  const rating = Number(ratingText);
  if (!(rating >= lowest && rating < highest) || !tagText) continue;
  if (Number(deviation) > 85 || Number(popularity) < 93 || Number(plays) < 2000) continue;
  if (moves.split(' ').length > 8) continue;

  const band = bands.get(Math.floor(rating / bandSize) * bandSize);
  const tags = [...new Set(tagText.split(' ').map((tag) => themes.indexOf(aliases[tag] ?? tag)))].filter((tag) => tag >= 0);
  if (!tags.some((tag) => band.counts[tag] < quota(rating))) continue;

  tags.forEach((tag) => (band.counts[tag] += 1));
  band.puzzles.push([id, fen, moves, rating, tags]);
}

const out = new URL('../public/puzzle-data/', import.meta.url);
mkdirSync(out, { recursive: true });
readdirSync(out).filter((name) => name.endsWith('.json')).forEach((name) => rmSync(new URL(name, out)));
let total = 0;
for (const [band, { puzzles, counts }] of bands) {
  total += puzzles.length;
  writeFileSync(new URL(`${band}.json`, out), JSON.stringify(puzzles));
  console.log(band, puzzles.length, counts.join(' '));
}
console.log(`${total} puzzles`);
