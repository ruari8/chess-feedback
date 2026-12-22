import { errorTags, type ErrorTag, type Phase } from '../chess/coach';
import type { Attempt } from '../training/puzzles';
import { themeStats } from '../training/puzzles';
import { drillPath } from '../training/themes';
import { speedLabels, type Digest, type Tally } from './digest';
import { openingFamily, outcomeOf, type Game } from './game';

/** Newest reviewed games first, only ones where we know your side. */
export function reviewedGames(games: Game[], digests: Record<string, Digest>, limit = Infinity) {
  const found: Array<{ game: Game; digest: Digest }> = [];
  for (const game of games) {
    const digest = digests[game.id];
    if (digest?.you) found.push({ game, digest });
    if (found.length >= limit) break;
  }
  return found;
}

export type TagStat = {
  tag: ErrorTag;
  count: number;
  games: number;
  loss: number;
  /** The puzzle theme that helps most, or null when puzzles aren't the cure. */
  theme: string | null;
};

/** The theme behind the costliest of these errors, which all share a tag. */
export function drillTheme(tag: ErrorTag, errors: Array<{ theme: string | null; loss: number }>): string | null {
  const loss = new Map<string, number>();
  for (const error of errors) if (error.theme && error.theme !== 'mix') loss.set(error.theme, (loss.get(error.theme) ?? 0) + error.loss);
  const worst = [...loss].sort((a, b) => b[1] - a[1])[0];
  // Tactics don't teach planning, so drifting only gets a drill when it was in an endgame.
  return worst?.[0] ?? (tag === 'positional' ? null : errorTags[tag].theme);
}

export function errorBreakdown(digests: Digest[]): TagStat[] {
  const byTag = new Map<ErrorTag, Array<{ game: number; theme: string; loss: number }>>();
  digests.forEach(({ errors }, game) => {
    for (const { tag, theme, loss } of errors) byTag.set(tag, [...(byTag.get(tag) ?? []), { game, theme, loss }]);
  });
  return [...byTag]
    .map(([tag, errors]) => ({
      tag,
      count: errors.length,
      games: new Set(errors.map((error) => error.game)).size,
      loss: errors.reduce((total, error) => total + error.loss, 0),
      theme: drillTheme(tag, errors),
    }))
    .sort((a, b) => b.loss - a.loss);
}

export function phaseBreakdown(digests: Digest[]): Array<{ phase: Phase } & Tally> {
  return (['opening', 'middlegame', 'endgame'] as const).map((phase) => ({ phase, ...sum(digests.map((digest) => digest.phases[phase])) }));
}

export function speedBreakdown(digests: Digest[]): Array<{ label: string } & Tally> {
  return speedLabels.map((label, index) => ({ label, ...sum(digests.map((digest) => digest.speeds[index])) }));
}

const sum = (tallies: Tally[]): Tally =>
  tallies.reduce((total, item) => ({ moves: total.moves + item.moves, errors: total.errors + item.errors }), { moves: 0, errors: 0 });

export type OpeningStat = { name: string; color: 'w' | 'b'; games: number; wins: number; draws: number; losses: number; score: number };

export function openingStats(games: Game[]): OpeningStat[] {
  const stats = new Map<string, OpeningStat>();
  for (const game of games) {
    const name = openingFamily(game.opening);
    const outcome = outcomeOf(game);
    if (!name || !game.you || outcome === 'unknown') continue;
    const key = `${game.you}:${name}`;
    const stat = stats.get(key) ?? { name, color: game.you, games: 0, wins: 0, draws: 0, losses: 0, score: 0 };
    stat.games += 1;
    if (outcome === 'win') stat.wins += 1;
    else if (outcome === 'draw') stat.draws += 1;
    else stat.losses += 1;
    stat.score = (stat.wins + stat.draws / 2) / stat.games;
    stats.set(key, stat);
  }
  return [...stats.values()].sort((a, b) => b.games - a.games);
}

/** Themes to lean on in mixed puzzles: what costs you games first, then what you miss in puzzles. */
export function weakThemes(digests: Digest[], attempts: Attempt[], limit = 4): string[] {
  const loss = new Map<string, number>();
  for (const digest of digests) {
    for (const error of digest.errors) if (error.theme !== 'mix') loss.set(error.theme, (loss.get(error.theme) ?? 0) + error.loss);
  }
  const fromGames = [...loss].sort((a, b) => b[1] - a[1]).map(([theme]) => theme);
  const fromPuzzles = themeStats(attempts)
    .filter((stat) => stat.attempts >= 5 && stat.accuracy < 0.6)
    .sort((a, b) => a.accuracy - b.accuracy)
    .map((stat) => stat.key);
  return [...new Set([...fromGames.slice(0, 3), ...fromPuzzles, ...fromGames])].slice(0, limit);
}

export type Finding = { id: string; title: string; detail: string; action?: { label: string; to: string } };

/** Reviewed games it takes before a repeat mistake means anything. */
export const neededForFindings = 3;

/** The few things most worth changing, each backed by a number from your games. */
export function findings(games: Game[], digests: Record<string, Digest>): Finding[] {
  const found: Finding[] = [];
  const reviewed = reviewedGames(games, digests, 40);
  const recent = reviewed.map(({ digest }) => digest);

  if (recent.length >= neededForFindings) {
    const tags = errorBreakdown(recent).filter((stat) => stat.tag !== 'positional' && stat.games >= 2);
    for (const stat of tags.slice(0, 2)) {
      const { label, habit } = errorTags[stat.tag];
      found.push({
        id: stat.tag,
        title: `${label} in ${stat.games} of your last ${recent.length} reviewed games`,
        detail: habit,
        action: stat.theme ? { label: 'Drill it', to: drillPath(stat.theme) } : undefined,
      });
    }

    const errors = recent.flatMap((digest) => digest.errors);
    const rushed = errors.filter((error) => (error.spent ?? 99) <= 3 && (error.clock ?? 0) >= 60);
    if (errors.length >= 10 && rushed.length / errors.length >= 0.25) {
      found.push({
        id: 'rushing',
        title: `${Math.round((rushed.length / errors.length) * 100)}% of your mistakes took 3 seconds or less, with over a minute left`,
        detail: "You had the time. Before each move, check what they can take or check.",
      });
    }
  }

  const byClass = new Map<string, Game[]>();
  for (const game of games.slice(0, 200)) {
    if (game.timeClass && outcomeOf(game) === 'loss') byClass.set(game.timeClass, [...(byClass.get(game.timeClass) ?? []), game]);
  }
  for (const [timeClass, losses] of byClass) {
    const onTime = losses.filter((game) => game.ending === 'timeout').length;
    if (losses.length >= 10 && onTime / losses.length >= 0.2) {
      found.push({
        id: `time-${timeClass}`,
        title: `${onTime} of your last ${losses.length} ${timeClass} losses were on time`,
        detail: 'Faster pattern recognition buys time on the clock. The shot clock trains exactly that.',
        action: { label: 'Start the shot clock', to: '/puzzles/clock' },
      });
    }
  }

  const openings = openingStats(games.slice(0, 200)).filter((stat) => stat.games >= 6 && stat.score <= 0.4);
  const worst = openings.sort((a, b) => a.score - b.score)[0];
  if (worst) {
    found.push({
      id: 'opening',
      title: `You score ${Math.round(worst.score * 100)}% in the ${worst.name} as ${worst.color === 'w' ? 'White' : 'Black'}`,
      detail: `${worst.wins} won, ${worst.losses} lost${worst.draws ? `, ${worst.draws} drawn` : ''}. Review a couple and compare your first moves with the book.`,
      action: { label: 'See those games', to: `/games?opening=${encodeURIComponent(worst.name)}&color=${worst.color}` },
    });
  }
  return found;
}
