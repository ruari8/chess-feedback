import { useMemo, useState } from 'react';
import { BookOpen, ChevronRight } from 'lucide-react';
import {
  moveLabel,
  scoreLabel,
  scoreToWhiteCp,
  winChanceFor,
  type Color,
  type ReviewMove,
} from '../chessReview';
import type { Engine } from '../engine';
import type { OpeningDecision, OpeningReport } from '../openings';
import { useEngineAnalysis } from '../useEngineAnalysis';

const maxAlternatives = 4;
/** Opening phase used for the "how did the opening go" verdict. */
const openingPlies = 20;

export function OpeningCard({
  report,
  headerName,
  userColor,
  reviewed,
  engine,
  depth,
  onExplore,
}: {
  report: OpeningReport | null;
  /** Opening name from the PGN headers, used when the book has nothing. */
  headerName?: string;
  userColor: Color;
  reviewed: ReviewMove[];
  engine: Engine;
  depth: number;
  onExplore: (fromPly: number, uci: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const decisions = useMemo(() => report?.decisions ?? [], [report]);
  const defaultPly = useMemo(() => {
    if (report?.exit?.color === userColor && decisions.some((d) => d.ply === report.exit?.ply)) {
      return report.exit.ply;
    }
    return decisions[0]?.ply;
  }, [decisions, report, userColor]);
  const [chosenPly, setChosenPly] = useState<number | undefined>();
  const decision = decisions.find((d) => d.ply === (chosenPly ?? defaultPly)) ?? null;

  const name = report?.opening?.name ?? headerName;
  if (!name && !decision) return null;

  return (
    <section className={`opening-card card ${open ? 'open' : ''}`} aria-label="Opening">
      <button type="button" className="opening-summary" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
        <BookOpen size={17} />
        <span className="opening-title">
          <strong>{name ?? 'Unknown opening'}</strong>
          <small>{theoryText(report, userColor)}</small>
        </span>
        {report?.opening?.eco ? <span className="eco">{report.opening.eco}</span> : null}
        <ChevronRight size={17} className="chevron" />
      </button>

      {open ? (
        <div className="opening-body">
          <p className="opening-verdict">{verdictText(reviewed, report, userColor)}</p>
          {decisions.length > 0 ? (
            <>
              <div className="decision-chips" role="tablist" aria-label="Your opening moves">
                {decisions.map((d) => (
                  <button
                    key={d.ply}
                    type="button"
                    role="tab"
                    aria-selected={d.ply === decision?.ply}
                    className={`decision-chip ${d.ply === decision?.ply ? 'active' : ''} ${d.inBook ? '' : 'off-book'}`}
                    onClick={() => setChosenPly(d.ply)}
                    title={d.inBook ? 'Theory move' : 'Left theory here'}
                  >
                    {moveLabel(d.fen, d.san)}
                  </button>
                ))}
              </div>
              {decision ? (
                <Alternatives
                  key={decision.ply}
                  decision={decision}
                  userColor={userColor}
                  engine={engine}
                  depth={depth}
                  onExplore={onExplore}
                />
              ) : null}
            </>
          ) : (
            <p className="muted small">No theory alternatives for your moves in this game.</p>
          )}
        </div>
      ) : null}
    </section>
  );
}

function Alternatives({
  decision,
  userColor,
  engine,
  depth,
  onExplore,
}: {
  decision: OpeningDecision;
  userColor: Color;
  engine: Engine;
  depth: number;
  onExplore: (fromPly: number, uci: string) => void;
}) {
  const rows = useMemo(() => {
    const top = decision.alternatives.slice(0, maxAlternatives);
    const played = decision.alternatives.find((alt) => alt.uci === decision.uci);
    const list = top.map((alt) => ({ uci: alt.uci, san: alt.san, name: alt.opening.name }));
    if (!top.some((alt) => alt.uci === decision.uci)) {
      list.push({ uci: decision.uci, san: decision.san, name: played?.opening.name ?? 'Out of theory' });
    }
    return list;
  }, [decision]);

  const searchMoves = useMemo(() => rows.map((row) => row.uci), [rows]);
  const { analysis, searching } = useEngineAnalysis(engine, decision.fen, {
    depth: Math.min(18, depth + 4),
    multiPv: rows.length,
    searchMoves,
  });

  const evals = new Map(
    (analysis?.lines ?? []).map((line) => [line.pv[0], scoreToWhiteCp(line.score, decision.fen)]),
  );
  const bestWin = Math.max(...rows.map((row) => winChanceFor(userColor, evals.get(row.uci) ?? null)));

  return (
    <div className="alternatives">
      <p className="muted small">
        {decision.inBook ? 'Main options here' : 'Theory here was'}
        {searching ? ' · checking with the engine…' : ' · click one to play it out'}
      </p>
      <ul>
        {rows.map((row) => {
          const whiteCp = evals.get(row.uci) ?? null;
          const forYou = whiteCp === null ? null : userColor === 'w' ? whiteCp : -whiteCp;
          const isPlayed = row.uci === decision.uci;
          const isTop = whiteCp !== null && winChanceFor(userColor, whiteCp) >= bestWin - 1;

          return (
            <li key={row.uci}>
              <button
                type="button"
                className={`alternative ${isPlayed ? 'played' : ''}`}
                onClick={() => onExplore(decision.ply - 1, row.uci)}
              >
                <strong>{moveLabel(decision.fen, row.san)}</strong>
                <span title={row.name}>{row.name}</span>
                {isPlayed ? <em>You</em> : isTop && !searching ? <em className="top">Top</em> : <em className="blank" />}
                <b className={forYou === null ? '' : forYou >= 0 ? 'plus' : 'minus'}>
                  {forYou === null ? '…' : scoreLabel(forYou)}
                </b>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="muted small">Evals are from your side: + means better for you.</p>
    </div>
  );
}

function theoryText(report: OpeningReport | null, userColor: Color): string {
  if (!report) return 'Opening from the game headers';
  const { exit, bookPlies } = report;
  if (!exit) return 'Stayed in theory the whole game';
  if (bookPlies === 0) return 'Out of theory from move 1';
  const who = exit.color === userColor ? 'You' : 'Your opponent';
  const ply = exit.ply;
  const number = Math.ceil(ply / 2);
  return `${who} left theory with ${number}${exit.color === 'w' ? '.' : '...'}${exit.san}`;
}

function verdictText(reviewed: ReviewMove[], report: OpeningReport | null, userColor: Color): string {
  if (reviewed.length === 0) return 'Analyse the game to see how the opening went.';
  // Judge the opening just after theory ended (the first non-book move and its reply),
  // so a later blunder doesn't get blamed on the opening.
  const exitPly = report?.exit?.ply ?? reviewed.length;
  const move = reviewed[Math.min(exitPly + 1, openingPlies, reviewed.length) - 1];
  const win = winChanceFor(userColor, move.evalAfter);
  const forYou = move.evalAfter === null ? null : userColor === 'w' ? move.evalAfter : -move.evalAfter;
  const label = forYou === null ? '' : ` (${scoreLabel(forYou)})`;
  const when = `When theory ended (move ${move.moveNumber})`;
  if (win >= 60) return `${when} you were better${label}.`;
  if (win <= 40) return `${when} you were already worse${label}. The choices below show where to improve.`;
  return `${when} the position was roughly level${label}.`;
}
