import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, FlipVertical2, Swords } from 'lucide-react';
import { Chess } from 'chess.js';
import { Link } from '../app/Link';
import { useSearch } from '../app/router';
import { materialFor, parseBoard, takenPieces } from '../chess/board';
import { explainMove, type ErrorTag } from '../chess/coach';
import { extendLine, lineFen, lineFrom, type Line } from '../chess/line';
import { isError, moveToUci, parsePgn, scoreToWhiteCp, sideToMove, uciToSan, type Color, type ReviewMove } from '../chess/review';
import { useEngineAnalysis } from '../chess/useEngineAnalysis';
import { endingText, movesKey, opponentOf, outcomeOf, type Game } from '../data/game';
import { library } from '../data/library';
import { liveEngine, reviewer, reviewNow, savedReview } from '../data/reviewer';
import { useStore } from '../data/store';
import { recordWork } from '../training/plan';
import { retryKeys, useRetry } from '../training/useRetry';
import { Board, type BoardArrow } from '../components/Board';
import { EvalBar } from '../components/EvalBar';
import { EvalGraph } from '../components/EvalGraph';
import { LinePanel } from '../components/LinePanel';
import { MoveCard } from '../components/MoveCard';
import { MoveList } from '../components/MoveList';
import { OpeningPanel } from '../components/OpeningPanel';
import { PlayerStrip } from '../components/PlayerStrip';
import { RetryPanel } from '../components/RetryPanel';
import { SummaryPanel } from '../components/SummaryPanel';
import { useKeys } from '../components/useKeys';
import '../components/workspace.css';
import './review.css';

type Tab = 'summary' | 'moves' | 'opening';
const tabs: Array<[Tab, string]> = [['summary', 'Summary'], ['moves', 'Moves'], ['opening', 'Opening']];
const noMoves: ReviewMove[] = [];
/** Errors where the opponent's reply is the point, so it's worth an arrow. */
const punished = new Set<ErrorTag>(['hung-piece', 'ignored-threat', 'undefended', 'bad-trade', 'allowed-fork', 'allowed-tactic', 'allowed-mate']);

export default function Review({ gameId }: { gameId: string }) {
  const game = useStore(library, (state) => state.games.find((item) => item.id === gameId));
  // Other moves make it another game, as far as this page is concerned.
  const key = game ? movesKey(game.pgn) : '';
  if (game) return <ReviewGame key={`${game.id} ${key}`} game={game} movesId={key} />;
  return (
    <div className="page">
      <h1>That game isn't here</h1>
      <p className="muted">It may have been imported in another browser. Your games are only stored on this one.</p>
      <p>
        <Link to="/games" className="text-link">Go to your games</Link>
      </p>
    </div>
  );
}

/** Saved review if there is one, otherwise starts one and streams it in. */
function useReview(gameId: string, key: string) {
  const digest = useStore(library, (state) => state.digests[gameId]);
  const streaming = useStore(reviewer, (state) => (state.activeId === gameId && state.activeKey === key ? state.moves : noMoves));
  const error = useStore(reviewer, (state) => state.errors[gameId]);
  const waiting = useStore(reviewer, (state) => state.activeId === gameId || state.queue.includes(gameId));
  const [read, setRead] = useState<{ moves: ReviewMove[] | null; digest: typeof digest } | null>(null);
  // Keeps the streamed moves up for the moment between finishing and reading the saved copy.
  const [held, setHeld] = useState(noMoves);
  if (streaming.length > 0 && streaming !== held) setHeld(streaming);

  useEffect(() => {
    let current = true;
    savedReview(gameId)
      .catch(() => null)
      .then((moves) => {
        if (!current) return;
        // No digest means the side or the clocks changed since, and only that part needs redoing.
        if (!moves || !digest) reviewNow(gameId);
        setRead({ moves, digest });
      });
    return () => {
      current = false;
    };
  }, [gameId, digest]);

  const saved = read?.moves ?? null;
  // A new digest means a review just finished, and its moves are about to be read.
  const stopped = read !== null && read.digest === digest && !saved && !waiting && !error;
  return { moves: saved ?? held, complete: saved !== null, stopped, error };
}

function ReviewGame({ game, movesId }: { game: Game; movesId: string }) {
  const parsed = useMemo(() => {
    try {
      return parsePgn(game.pgn);
    } catch {
      return null;
    }
  }, [game.pgn]);
  const { moves, complete, stopped, error } = useReview(game.id, movesId);
  const search = useSearch();
  const [chosenPly, setPly] = useState(() => Number(search.get('ply')) || 0);
  const [tab, setTab] = useState<Tab>(() => (search.has('ply') ? 'moves' : 'summary'));
  const [flipped, setFlipped] = useState(false);
  const [line, setLine] = useState<Line | null>(null);
  const [retryPly, setRetryPly] = useState<number | null>(null);
  /** The retry is for the brilliant move that was there, not just a better one. */
  const [hunting, setHunting] = useState(false);
  const [showThreat, setShowThreat] = useState(false);
  /** Ply of the move picked on the Opening tab. */
  const [openingPly, setOpeningPly] = useState<number | null>(null);

  const total = parsed?.moves.length ?? 0;
  // The Opening tab has its own place in the game, so leaving it brings you back to where you were.
  const inOpening = tab === 'opening' && openingPly !== null;
  // Links can ask for a move the game doesn't have.
  const ply = Math.max(0, Math.min(total, Math.trunc(inOpening ? openingPly - 1 : chosenPly)));
  const you = game.you;
  const orientation: Color = (you === 'b') !== flipped ? 'b' : 'w';
  const move = ply > 0 ? moves[ply - 1] : undefined;
  const retryMove = retryPly !== null ? (moves[retryPly - 1] ?? null) : null;
  const retry = useRetry(retryMove, hunting ? retryMove?.chance : null);

  const gameFen = !parsed ? new Chess().fen() : ply === 0 ? parsed.startingFen : parsed.moves[ply - 1].after;
  const fen = line ? lineFen(line) : (retry.fen ?? gameFen);
  const taken = useMemo(() => {
    if (!parsed) return { w: '', b: '' };
    const played = [parsed.startingFen, ...parsed.moves.map((item) => item.after)];
    const root = line ? line.startFen : fen;
    const at = played.indexOf(root);
    // A move tried in a retry isn't in the game, so it follows the position it was tried from.
    const path = at >= 0 ? played.slice(0, at + 1) : [...played.slice(0, retryPly ?? ply + 1), root];
    return takenPieces(line ? [...path, ...line.moves.slice(0, line.cursor).map((item) => item.fen)] : path);
  }, [parsed, line, fen, retryPly, ply]);
  const explanation = useMemo(() => (move ? explainMove(move, you) : null), [move, you]);
  const moments = useMemo(() => keyMoments(moves, you), [moves, you]);

  const live = useEngineAnalysis(line ? liveEngine : null, line ? fen : null, { depth: 20, multiPv: 3 });
  const threatFen = useMemo(() => (showThreat && !retryMove ? passedFen(fen) : null), [showThreat, retryMove, fen]);
  const threat = useEngineAnalysis(threatFen ? liveEngine : null, threatFen, { depth: 12 });

  const seen = useRef(new Set<number>());
  useEffect(() => {
    if (ply > 0) seen.current.add(ply);
    if (complete && seen.current.size >= 3) recordWork({ review: game.id });
  }, [ply, complete, game.id]);

  const goTo = useCallback(
    (target: number) => {
      setLine(null);
      setRetryPly(null);
      setPly(Math.max(0, Math.min(total, target)));
      setTab('moves');
    },
    [total],
  );

  function step(delta: number) {
    if (line) setLine({ ...line, cursor: Math.max(0, Math.min(line.moves.length, line.cursor + delta)) });
    else if (retryPly === null) goTo(ply + delta);
  }

  function leave() {
    setLine(null);
    setRetryPly(null);
    setShowThreat(false);
  }

  /** Moving around the game would give up the retry, so it waits until that's done. */
  const retrying = retryMove !== null;
  const nextMoment = moments.find((item) => item.ply > ply);
  const previousMoment = moments.findLast((item) => item.ply < ply);

  useKeys({
    ArrowLeft: () => step(-1),
    ArrowRight: () => step(1),
    ArrowUp: () => !retrying && previousMoment && goTo(previousMoment.ply),
    ArrowDown: () => !retrying && nextMoment && goTo(nextMoment.ply),
    Home: () => (line ? step(-line.cursor) : !retrying && goTo(0)),
    End: () => (line ? step(line.moves.length) : !retrying && goTo(total)),
    Escape: leave,
    f: () => setFlipped(!flipped),
    t: () => !retrying && setShowThreat(!showThreat),
    ...(retrying ? retryKeys(retry, () => goTo(retryPly!)) : {}),
  });

  const onMove = useCallback(
    (uci: string) => {
      if (retryPly !== null && !line) return retry.play(uci);
      if (line) return setLine(extendLine(line, uci));
      const next = parsed?.moves[ply];
      if (next && moveToUci(next) === uci) return goTo(ply + 1);
      setLine(lineFrom(gameFen, [uci]));
    },
    [retryPly, line, retry, parsed, ply, goTo, gameFen],
  );

  const threatUci = threat.analysis?.lines[0]?.pv[0];
  const liveUci = live.analysis?.lines[0]?.pv[0];
  const arrows = useMemo<BoardArrow[]>(() => {
    if (threatUci) return [{ uci: threatUci, tone: 'threat' }];
    if (line) return liveUci ? [{ uci: liveUci, tone: 'best' }] : [];
    if (retryMove) return retry.arrows;
    if (!move || !explanation || inOpening) return [];
    const found: BoardArrow[] = [];
    if (explanation.tag && punished.has(explanation.tag) && move.replyPv[0]) found.push({ uci: move.replyPv[0], tone: 'threat' });
    if ((isError(move) || move.classification === 'inaccuracy') && move.bestUci) found.push({ uci: move.bestUci, tone: 'best' });
    return found;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- retry.arrows is rebuilt every render; its inputs are status and verdict
  }, [threatUci, line, liveUci, retryMove, retry.status, retry.verdict, move, explanation, inOpening]);

  if (!parsed) {
    return (
      <div className="page">
        <h1>This game can't be read</h1>
        <p className="muted">Its PGN is damaged. Copy it from Chess.com again (Share, then PGN) and paste it on the Games page.</p>
      </div>
    );
  }

  const lastMove = line
    ? line.moves[line.cursor - 1]?.uci
    : retryMove
      ? (retry.tried ?? (retryPly! > 1 ? moveToUci(parsed.moves[retryPly! - 2]) : undefined))
      : ply > 0
        ? moveToUci(parsed.moves[ply - 1])
        : undefined;
  const evaluation = line
    ? live.analysis?.lines[0]
      ? scoreToWhiteCp(live.analysis.lines[0].score, fen)
      : null
    : retryMove
      ? null
      : ply === 0
        ? (moves[0]?.evalBefore ?? null)
        : (move?.evalAfter ?? null);

  const lead = materialFor(parseBoard(fen), 'w');
  const clockPly = retryPly !== null ? retryPly - 1 : ply;
  const strip = (color: Color) => (
    <PlayerStrip
      name={color === 'w' ? game.white : game.black}
      elo={color === 'w' ? game.whiteElo : game.blackElo}
      color={color}
      clock={clockAt(parsed.clocks, clockPly, color)}
      taken={taken[color]}
      lead={color === 'w' ? lead : -lead}
      toMove={sideToMove(fen) === color}
    />
  );

  return (
    <div className="workspace">
      <section className="stage" aria-label="Board">
        {strip(orientation === 'w' ? 'b' : 'w')}
        <div className="stage-board">
          <EvalBar whiteCp={evaluation} orientation={orientation} />
          <Board
            fen={fen}
            orientation={orientation}
            lastMove={lastMove}
            arrows={arrows}
            badge={!line && retry.chance && retry.status === 'solved' ? { square: retry.answerPv[0].slice(2, 4), classification: 'brilliant' } : !line && !retryMove && !inOpening && move ? { square: move.uci.slice(2, 4), classification: move.classification } : null}
            focus={!line && !retryMove && !inOpening && !threatUci && explanation?.tag ? explanation.focus : undefined}
            hint={line ? null : retry.hintSquare}
            movable={retryMove && !line ? (retry.status === 'solving' ? retryMove.color : null) : 'both'}
            onMove={onMove}
          />
        </div>
        {strip(orientation)}
        <div className="controls">
          <button type="button" className="button icon" onClick={() => (line ? step(-line.cursor) : goTo(0))} disabled={retrying} aria-label="First position" title="First position (Home)">
            <ChevronsLeft size={20} />
          </button>
          <button type="button" className="button icon" onClick={() => step(-1)} disabled={line ? line.cursor === 0 : retrying || ply === 0} aria-label="Previous move" title="Previous move (left arrow)">
            <ChevronLeft size={20} />
          </button>
          <button type="button" className="button icon" onClick={() => step(1)} disabled={line ? line.cursor === line.moves.length : retrying || ply === total} aria-label="Next move" title="Next move (right arrow)">
            <ChevronRight size={20} />
          </button>
          <button type="button" className="button icon" onClick={() => (line ? step(line.moves.length) : goTo(total))} disabled={retrying} aria-label="Last position" title="Last position (End)">
            <ChevronsRight size={20} />
          </button>
          <span className="controls-gap" />
          <button type="button" className={`button ${showThreat ? 'on' : ''}`} aria-pressed={showThreat} disabled={retrying} onClick={() => setShowThreat(!showThreat)} title="What would the other side play if it were their turn? (T)">
            <Swords size={18} aria-hidden="true" />
            Threat
          </button>
          <button type="button" className="button icon" onClick={() => setFlipped(!flipped)} aria-label="Flip board" title="Flip board (F)">
            <FlipVertical2 size={18} />
          </button>
        </div>
      </section>

      <aside className="panel" aria-label="Review">
        <header className="panel-head">
          <h1>{resultSentence(game)}</h1>
          {stopped ? (
            <div className="panel-progress">
              <span className="small muted">The review was stopped.</span>
              <button type="button" className="button" onClick={() => reviewNow(game.id)}>Finish it</button>
            </div>
          ) : !complete && !error ? (
            <div className="panel-progress" role="status">
              <span className="meter">
                <span style={{ width: `${total ? (moves.length / total) * 100 : 0}%` }} />
              </span>
              <span className="small muted">Reviewing</span>
            </div>
          ) : null}
          {error ? (
            <p className="error" role="alert">
              {error} <button type="button" className="button" onClick={() => reviewNow(game.id)}>Try again</button>
            </p>
          ) : null}
          {showThreat && !retrying ? <p className="threat-note small">{threatNote(fen, threatFen, threatUci, threat.searching)}</p> : null}
        </header>

        {line ? (
          <LinePanel line={line} analysis={live.analysis} searching={live.searching} onChange={setLine} onPlay={onMove} onClose={() => setLine(null)} />
        ) : retryMove ? (
          <RetryPanel
            move={retryMove}
            retry={retry}
            next={
              <button type="button" className="button primary" onClick={() => goTo(retryPly!)}>
                Back to the game
              </button>
            }
          />
        ) : (
          <>
            <div className="tabs" role="tablist">
              {tabs.map(([key, label]) => (
                <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>
                  {label}
                </button>
              ))}
            </div>
            {tab === 'summary' ? (
              <SummaryPanel game={game} moves={moves} complete={complete} moments={moments} onSelect={goTo} />
            ) : tab === 'opening' ? (
              <OpeningPanel
                game={game}
                parsed={parsed}
                moves={moves}
                chosen={openingPly}
                onChoose={setOpeningPly}
                onExplore={(from, uci) => setLine(lineFrom(from === 0 ? parsed.startingFen : parsed.moves[from - 1].after, [uci]))}
              />
            ) : (
              <>
                <MoveCard
                  move={move}
                  explanation={explanation}
                  waiting={ply > moves.length}
                  yours={move?.color === you}
                  next={nextMoment ?? null}
                  onNext={() => goTo(nextMoment ? nextMoment.ply : ply + 1)}
                  onRetry={() => {
                    setHunting(false);
                    setRetryPly(ply);
                  }}
                  onHunt={() => {
                    setHunting(true);
                    setRetryPly(ply);
                  }}
                  onShowChance={() => move?.chance && setLine(lineFrom(move.before, move.chance.pv.slice(0, 8)))}
                  onShowBest={() => move && setLine(lineFrom(move.before, move.bestPv.slice(0, 8)))}
                  onShowReply={() => move && setLine(lineFrom(move.after, move.replyPv.slice(0, 8)))}
                />
                <MoveList moves={parsed.moves} reviewed={moves} ply={ply} onSelect={goTo} />
              </>
            )}
            <EvalGraph moves={moves} total={total} ply={ply} onSelect={goTo} />
          </>
        )}
      </aside>
    </div>
  );
}

/** The moves that decided the game, for either side, in order, and the brilliant ones you missed. */
function keyMoments(moves: ReviewMove[], you: Color | null): ReviewMove[] {
  const missed = (move: ReviewMove) => move.chance !== undefined && move.color === you;
  const swing = (move: ReviewMove) => (missed(move) || move.classification === 'brilliant' ? 100 : isError(move) ? move.winBefore - move.winAfter : 12);
  return moves
    .filter((move) => isError(move) || move.classification === 'brilliant' || move.classification === 'great' || missed(move))
    .sort((a, b) => swing(b) - swing(a))
    .slice(0, 8)
    .sort((a, b) => a.ply - b.ply);
}

/** The same position with the turn handed over, to see what the other side is threatening. */
function passedFen(fen: string): string | null {
  const parts = fen.split(' ');
  parts[1] = parts[1] === 'w' ? 'b' : 'w';
  parts[3] = '-';
  try {
    const now = new Chess(fen);
    if (now.isGameOver() || now.inCheck()) return null;
    const passed = parts.join(' ');
    return new Chess(passed).moves().length > 0 ? passed : null;
  } catch {
    return null;
  }
}

function threatNote(fen: string, passed: string | null, uci: string | undefined, searching: boolean): string {
  const mover = sideToMove(fen) === 'w' ? 'White' : 'Black';
  const other = mover === 'White' ? 'Black' : 'White';
  if (!passed) return `${mover} is in check or the game is over, so there's no separate threat to show.`;
  if (!uci) return searching ? 'Looking for the threat…' : 'No clear threat.';
  return `If ${mover} did nothing, ${other} would play ${uciToSan(passed, uci)}.`;
}

function resultSentence(game: Game): string {
  const outcome = outcomeOf(game);
  const how = endingText(game);
  if (outcome === 'win') return `You beat ${opponentOf(game)} ${how}`.trim();
  if (outcome === 'loss') return `You lost to ${opponentOf(game)} ${how}`.trim();
  if (outcome === 'draw' && game.you) return `You drew with ${opponentOf(game)} ${how}`.trim();
  return `${game.white} against ${game.black}`;
}

function clockAt(clocks: Array<number | undefined>, ply: number, color: Color): number | undefined {
  // White moves on odd plies, so their latest clock sits at an even index.
  let index = Math.min(ply, clocks.length) - 1;
  if (index >= 0 && index % 2 !== (color === 'w' ? 0 : 1)) index -= 1;
  return index >= 0 ? clocks[index] : clocks[color === 'w' ? 0 : 1];
}
