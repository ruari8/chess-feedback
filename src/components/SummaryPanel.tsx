import { useMemo } from 'react';
import { Link } from '../app/Link';
import { errorTags, explainMove, type ErrorTag } from '../chess/coach';
import { classifications, isError, moveLabel, sideStats, type Color, type ReviewMove } from '../chess/review';
import type { Game } from '../data/game';
import { drillTheme } from '../data/insights';
import { chooseSide } from '../data/reviewer';
import { drillPath, themeName } from '../training/themes';
import { classificationNames } from './classificationNames';
import { Glyph } from './Glyph';

export function SummaryPanel({
  game,
  moves,
  complete,
  moments,
  onSelect,
}: {
  game: Game;
  moves: ReviewMove[];
  complete: boolean;
  moments: ReviewMove[];
  onSelect: (ply: number) => void;
}) {
  const you: Color = game.you ?? 'w';
  const them: Color = you === 'w' ? 'b' : 'w';
  const [mine, theirs] = useMemo(() => [sideStats(moves, you), sideStats(moves, them)], [moves, you, them]);
  const lesson = useMemo(() => (complete && game.you ? biggestLesson(moves, game.you) : null), [complete, moves, game.you]);

  return (
    <div className="summary">
      {!game.you ? (
        <p className="summary-side">
          Which side were you?
          <button type="button" className="button" onClick={() => void chooseSide(game.id, 'w')}>White</button>
          <button type="button" className="button" onClick={() => void chooseSide(game.id, 'b')}>Black</button>
        </p>
      ) : null}

      <table className="scores numeric">
        <thead>
          <tr>
            <td />
            <th scope="col">{game.you ? 'You' : 'White'}</th>
            <th scope="col">{game.you ? 'Them' : 'Black'}</th>
          </tr>
        </thead>
        <tbody>
          <tr className="accuracy">
            <th scope="row">Accuracy</th>
            <td>{complete ? `${mine.accuracy.toFixed(1)}%` : '–'}</td>
            <td>{complete ? `${theirs.accuracy.toFixed(1)}%` : '–'}</td>
          </tr>
          {classifications
            .filter((name) => name !== 'forced' && mine.counts[name] + theirs.counts[name] > 0)
            .map((name) => (
              <tr key={name}>
                <th scope="row">
                  <Glyph classification={name} />
                  {classificationNames[name]}
                </th>
                <td className={mine.counts[name] ? '' : 'zero'}>{mine.counts[name]}</td>
                <td className={theirs.counts[name] ? '' : 'zero'}>{theirs.counts[name]}</td>
              </tr>
            ))}
        </tbody>
      </table>

      {lesson ? (
        <section className="lesson">
          <h2>Take this from it</h2>
          <p>{lesson.text}</p>
          {lesson.theme ? (
            <Link to={drillPath(lesson.theme)} className="text-link">
              Practise {themeName(lesson.theme).toLowerCase()}
            </Link>
          ) : null}
        </section>
      ) : null}

      {moments.length > 0 ? (
        <section>
          <h2>Key moments</h2>
          <ol className="moments">
            {moments.map((move) => (
              <li key={move.ply}>
                <button type="button" onClick={() => onSelect(move.ply)}>
                  <Glyph classification={move.classification} />
                  <b>{moveLabel(move.before, move.san)}</b>
                  <span>
                    {game.you && move.color !== game.you ? 'Them: ' : ''}
                    {explainMove(move, game.you).headline}
                    {move.chance && move.color === game.you ? <em>There was a brilliant move here</em> : null}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </div>
  );
}

function biggestLesson(moves: ReviewMove[], you: Color): { text: string; theme: string | null } {
  const byTag = new Map<ErrorTag, Array<{ loss: number; theme: string | null }>>();
  for (const move of moves) {
    if (move.color !== you || !isError(move)) continue;
    const { tag, theme } = explainMove(move, you);
    if (!tag) continue;
    byTag.set(tag, [...(byTag.get(tag) ?? []), { loss: move.winBefore - move.winAfter, theme }]);
  }
  const cost = (errors: Array<{ loss: number }>) => errors.reduce((total, error) => total + error.loss, 0);
  const worst = [...byTag].sort((a, b) => cost(b[1]) - cost(a[1]))[0];
  if (!worst) return { text: 'No mistakes from you in this one. Look at what they got wrong, and check you punished it the best way.', theme: null };
  const [tag, errors] = worst;
  return { text: `${errorTags[tag].label}${errors.length > 1 ? ` ${errors.length} times` : ''}. ${errorTags[tag].habit}`, theme: drillTheme(tag, errors) };
}
