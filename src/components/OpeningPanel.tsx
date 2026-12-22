import { useEffect, useMemo, useState } from 'react';
import { loadOpeningBook, type OpeningBook, type OpeningDecision, type OpeningReport } from '../chess/openings';
import { moveLabel, scoreLabel, scoreToWhiteCp, winChanceFor, type Color, type ParsedGame, type ReviewMove } from '../chess/review';
import { useEngineAnalysis } from '../chess/useEngineAnalysis';
import { openingFamily, type Game } from '../data/game';
import { openingStats } from '../data/insights';
import { library } from '../data/library';
import { liveEngine } from '../data/reviewer';
import { useStore } from '../data/store';

const maxAlternatives = 4;

/** How the opening went, where it left the book, and what else you could have played. */
export function OpeningPanel({
  game,
  parsed,
  moves,
  chosen,
  onChoose,
  onExplore,
}: {
  game: Game;
  parsed: ParsedGame;
  moves: ReviewMove[];
  /** Ply of the move being looked at. The board shows the position it was played from. */
  chosen: number | null;
  onChoose: (ply: number) => void;
  onExplore: (fromPly: number, uci: string) => void;
}) {
  const you: Color = game.you ?? 'w';
  const [book, setBook] = useState<OpeningBook | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    loadOpeningBook().then(setBook, () => setFailed(true));
  }, []);

  const report = useMemo(() => book?.report(parsed.startingFen, parsed.moves, you) ?? null, [book, parsed, you]);
  const decision = report?.decisions.find((item) => item.ply === chosen) ?? report?.decisions.at(-1) ?? null;
  const showing = decision?.ply;
  useEffect(() => {
    if (showing !== undefined && showing !== chosen) onChoose(showing);
  }, [showing, chosen, onChoose]);

  const games = useStore(library, (state) => state.games);
  const family = openingFamily(game.opening);
  const record = useMemo(() => openingStats(games).find((stat) => stat.name === family && stat.color === you), [games, family, you]);

  if (failed) return <p className="error coach">The opening book didn't load. Reload the page to try again.</p>;
  if (!book) return <p className="muted coach">Opening the book…</p>;
  if (!report) return <p className="muted coach">This game started from a set-up position, so there's no opening to look at.</p>;

  return (
    <div className="coach opening">
      <h2>{report.opening?.name ?? family ?? 'Unnamed opening'}</h2>
      <p>{exitText(report, you)} {verdict(moves, report, you)}</p>
      {record && record.games > 1 ? (
        <p className="muted">
          Your record in the {record.name} as {you === 'w' ? 'White' : 'Black'}: {record.wins} won, {record.losses} lost{record.draws ? `, ${record.draws} drawn` : ''}.
        </p>
      ) : null}

      {decision ? (
        <>
          <h3>Your moves</h3>
          <div className="chips">
            {report.decisions.map((item) => (
              <button
                key={item.ply}
                type="button"
                className={item.inBook ? '' : 'off-book'}
                aria-current={item === decision ? 'true' : undefined}
                onClick={() => onChoose(item.ply)}
              >
                {moveLabel(item.fen, item.san)}
              </button>
            ))}
          </div>
          <Alternatives key={decision.ply} decision={decision} onExplore={onExplore} />
        </>
      ) : null}
    </div>
  );
}

function Alternatives({ decision, onExplore }: { decision: OpeningDecision; onExplore: (fromPly: number, uci: string) => void }) {
  const rows = useMemo(() => {
    const top = decision.alternatives.slice(0, maxAlternatives).map(({ uci, san, opening }) => ({ uci, san, name: opening.name }));
    if (top.some((row) => row.uci === decision.uci)) return top;
    const played = decision.alternatives.find((item) => item.uci === decision.uci);
    return [...top, { uci: decision.uci, san: decision.san, name: played?.opening.name ?? 'Not in the book' }];
  }, [decision]);
  const searchMoves = useMemo(() => rows.map((row) => row.uci), [rows]);
  const { analysis } = useEngineAnalysis(liveEngine, decision.fen, { depth: 16, multiPv: rows.length, searchMoves });
  const scores = new Map(analysis?.lines.map((line) => [line.pv[0], scoreToWhiteCp(line.score, decision.fen)]));

  return (
    <ul className="alternatives">
      {rows.map((row) => {
        const cp = scores.get(row.uci) ?? null;
        return (
          <li key={row.uci}>
            <button type="button" onClick={() => onExplore(decision.ply - 1, row.uci)} title="Try it on the board">
              <b>{moveLabel(decision.fen, row.san)}</b>
              <span className="muted">{row.name}</span>
              {row.uci === decision.uci ? <em>You</em> : null}
              <strong className="numeric">{cp === null ? '…' : scoreLabel(cp)}</strong>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function exitText({ exit, bookPlies }: OpeningReport, you: Color): string {
  if (!exit) return 'The whole game stayed in the book.';
  if (bookPlies === 0) return 'This left the book on move one.';
  const label = `${Math.ceil(exit.ply / 2)}${exit.color === 'w' ? '.' : '...'}${exit.san}`;
  return `${exit.color === you ? 'You' : 'They'} left the book with ${label}.`;
}

function verdict(moves: ReviewMove[], report: OpeningReport, you: Color): string {
  // Judged just after the book ends, so a later blunder isn't blamed on the opening.
  const at = moves[Math.min((report.exit?.ply ?? moves.length) + 1, 20, moves.length) - 1];
  if (!at) return '';
  const win = winChanceFor(you, at.evalAfter);
  if (win >= 58) return 'You came out of it better.';
  if (win <= 42) return 'You came out of it worse, so this one is worth a look.';
  return 'It was level at that point.';
}
