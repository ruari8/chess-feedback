import type { AnalyzeOptions, EngineAnalysis } from './engine';
import { isBrilliant, scoreToWhiteCp, sideToMove, soundLoss, uciToSan, winChanceFor, type Chance } from './review';
import { sacrificeOf, sacrifices } from './sacrifice';

type Analyze = (fen: string, options: AnalyzeOptions) => Promise<EngineAnalysis>;

/** A quick look at every sacrifice, to see if one is worth a proper search. */
const glance = { depth: 12, nodes: 60_000, multiPv: 2 };
/** The quick look can be off by this much and still be worth checking. */
const doubt = 6;

/**
 * Finds a sacrifice that works, even when the engine likes a quieter move just as much.
 * `known` is the normal analysis of the position.
 */
export async function findChance(fen: string, known: EngineAnalysis, analyze: Analyze, search: AnalyzeOptions): Promise<Chance | null> {
  const color = sideToMove(fen);
  const winOf = (line: EngineAnalysis['lines'][number] | undefined) => winChanceFor(color, scoreToWhiteCp(line?.score, fen));
  const best = winOf(known.lines[0]);
  // Losing, or so far ahead that nothing needs giving up.
  if (known.lines.length < 2 || !isBrilliant(best, winOf(known.lines[1]))) return null;

  const moves = sacrifices(fen);
  if (moves.length === 0) return null;
  const { signal } = search;
  const quick = await analyze(fen, { ...glance, searchMoves: moves, signal });
  for (const line of quick.lines) {
    if (winOf(line) < best - soundLoss - doubt) break;
    const uci = line.pv[0];
    if (!uci) continue;
    const [found] = (await analyze(fen, { ...search, multiPv: 1, searchMoves: [uci] })).lines;
    if (!found?.pv.length) continue;
    const without = known.lines.find((other) => other.pv[0] !== uci);
    const win = winOf(found);
    if (win > best - soundLoss && isBrilliant(win, winOf(without)) && sacrificeOf(fen, uci, found.pv.slice(1))) {
      return { uci, san: uciToSan(fen, uci), pv: found.pv.slice(0, 16), win };
    }
  }
  return null;
}
