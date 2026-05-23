import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chessboard, type Arrow } from 'react-chessboard';
import {
  Activity,
  BarChart3,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  ExternalLink,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Target,
} from 'lucide-react';
import './App.css';
import {
  classifyMove,
  parsePgn,
  scoreLabel,
  summarizeReview,
  uciToSan,
  type EngineAnalysis,
  type MoveClassification,
  type ParsedGame,
  type ReviewMove,
  type ReviewSummary,
} from './chessReview';
import { samplePgn } from './sampleGame';
import { StockfishEngine } from './stockfishEngine';
import { clearImportedGameHash, readImportedGame } from './importPayload';
import {
  importChessComGame,
  parseChessComGameUrl,
  type ChessComImportResult,
} from './chessComImport';

const classificationLabels: Record<MoveClassification, string> = {
  book: 'Book',
  best: 'Best',
  excellent: 'Excellent',
  good: 'Good',
  inaccuracy: 'Inaccuracy',
  mistake: 'Mistake',
  blunder: 'Blunder',
  'missed mate': 'Missed mate',
};

function App() {
  const [initialImportedGame] = useState(() => readImportedGame());
  const importedGameRef = useRef(initialImportedGame);
  const [pgn, setPgn] = useState(() => initialImportedGame?.pgn ?? samplePgn);
  const [chessComUsername, setChessComUsername] = useState(
    () => window.localStorage.getItem('chess-feedback:chess-com-username') ?? '',
  );
  const [sourceInfo, setSourceInfo] = useState<ChessComImportResult | null>(() =>
    initialImportedGame
      ? {
          completionState: initialImportedGame.completionState ?? 'unknown',
          extractionMethod: initialImportedGame.extractionMethod ?? 'Imported game',
          pgn: initialImportedGame.pgn,
          source: initialImportedGame.source ?? '',
        }
      : null,
  );
  const [depth, setDepth] = useState(8);
  const [parsedGame, setParsedGame] = useState<ParsedGame | null>(null);
  const [summary, setSummary] = useState<ReviewSummary | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [positionMode, setPositionMode] = useState<'before' | 'after'>('after');
  const [orientation, setOrientation] = useState<'white' | 'black'>('white');
  const [status, setStatus] = useState('Ready');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const engineRef = useRef<StockfishEngine | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const autoStartedRef = useRef(false);

  const activeMove = summary?.moves[activeIndex] ?? null;
  const boardFen =
    activeMove && positionMode === 'before'
      ? activeMove.before
      : activeMove?.after ?? parsedGame?.startingFen ?? undefined;
  const movePairs = useMemo(() => pairMoves(summary?.moves ?? []), [summary]);
  const reviewTitle = summary
    ? `${summary.white} vs ${summary.black}`
    : 'Local Chess Review';

  const arrows = useMemo<Arrow[]>(() => {
    if (!activeMove || positionMode !== 'before') return [];
    const moveArrow: Arrow = {
      startSquare: activeMove.from,
      endSquare: activeMove.to,
      color: 'rgba(255, 181, 68, 0.78)',
    };
    const bestArrow =
      activeMove.bestMove.length >= 4
        ? {
            startSquare: activeMove.bestMove.slice(0, 2),
            endSquare: activeMove.bestMove.slice(2, 4),
            color: 'rgba(30, 132, 94, 0.75)',
          }
        : null;
    return bestArrow ? [moveArrow, bestArrow] : [moveArrow];
  }, [activeMove, positionMode]);

  const runReview = useCallback(async (pgnOverride?: string, sourceOverride?: ChessComImportResult | null) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      setError(null);
      setIsAnalyzing(true);
      setProgress(0);
      setStatus('Parsing PGN');
      setActiveIndex(0);

      let currentPgn = pgnOverride ?? pgn;
      let nextSourceInfo = sourceOverride;
      const chessComGame = parseChessComGameUrl(currentPgn);

      if (chessComGame) {
        setStatus('Importing Chess.com game');
        const imported = await importChessComGame({
          gameId: chessComGame.gameId,
          source: chessComGame.source,
          username: chessComUsername,
        });
        currentPgn = imported.pgn;
        nextSourceInfo = imported;
      }

      if (pgnOverride || chessComGame) setPgn(currentPgn);
      if (nextSourceInfo !== undefined) setSourceInfo(nextSourceInfo);

      const parsed = parsePgn(currentPgn);
      const total = parsed.moves.length;
      const reviewed: ReviewMove[] = [];
      const cache = new Map<string, EngineAnalysis>();

      setParsedGame(parsed);
      setSummary(summarizeReview(parsed, []));

      const engine = engineRef.current ?? new StockfishEngine();
      engineRef.current = engine;

      const analyzeFen = async (fen: string) => {
        const cached = cache.get(fen);
        if (cached) return cached;
        const analysis = await engine.analyze(fen, depth, controller.signal);
        cache.set(fen, analysis);
        return analysis;
      };

      for (let index = 0; index < parsed.moves.length; index += 1) {
        const move = parsed.moves[index];
        setStatus(`Analyzing ${move.san}`);

        const before = await analyzeFen(move.before);
        const after = await analyzeFen(move.after);
        reviewed.push(classifyMove({ ply: index + 1, move, before, after }));

        setProgress(Math.round(((index + 1) / total) * 100));
        setActiveIndex(index);
        setSummary(summarizeReview(parsed, [...reviewed]));
      }

      setStatus('Review complete');
      setProgress(100);
    } catch (caught) {
      if (caught instanceof DOMException && caught.name === 'AbortError') {
        setStatus('Stopped');
      } else {
        setError(caught instanceof Error ? caught.message : 'Review failed.');
        setStatus('Ready');
      }
    } finally {
      setIsAnalyzing(false);
      abortRef.current = null;
    }
  }, [chessComUsername, depth, pgn]);

  useEffect(() => {
    const importedGame = importedGameRef.current;
    if (!importedGame || autoStartedRef.current) return;

    autoStartedRef.current = true;
    clearImportedGameHash();

    if (importedGame.autoAnalyze !== false) {
      void runReview(importedGame.pgn, sourceInfo);
    }
  }, [runReview, sourceInfo]);

  function updateChessComUsername(value: string) {
    setChessComUsername(value);
    window.localStorage.setItem('chess-feedback:chess-com-username', value.trim().replace(/^@/, ''));
  }

  function stopReview() {
    abortRef.current?.abort();
  }

  function step(delta: number) {
    if (!summary?.moves.length) return;
    setActiveIndex((current) =>
      Math.max(0, Math.min(summary.moves.length - 1, current + delta)),
    );
  }

  return (
    <main className="app-shell">
      <section className="review-stage" aria-label="Chess review workspace">
        <header className="topbar">
          <div>
            <p className="eyebrow">Post-game engine review</p>
            <h1>{reviewTitle}</h1>
          </div>
          <div className="top-actions">
            <button
              type="button"
              className="icon-button"
              onClick={() => setOrientation((current) => (current === 'white' ? 'black' : 'white'))}
              aria-label="Flip board"
              title="Flip board"
            >
              <RotateCcw size={18} />
            </button>
            {isAnalyzing ? (
              <button type="button" className="command danger" onClick={stopReview}>
                <Pause size={18} />
                Stop
              </button>
            ) : (
              <button type="button" className="command primary" onClick={() => void runReview()}>
                <Play size={18} />
                Analyze
              </button>
            )}
          </div>
        </header>

        <div className="workspace-grid">
          <aside className="input-panel" aria-label="PGN input">
            <div className="panel-header">
              <ClipboardPaste size={18} />
              <span>PGN</span>
            </div>
            <textarea
              value={pgn}
              onChange={(event) => {
                setPgn(event.target.value);
                setSourceInfo(null);
              }}
              spellCheck={false}
              aria-label="PGN or Chess.com URL"
            />
            <div className="url-import-row">
              <label htmlFor="chesscom-username">Chess.com user</label>
              <input
                id="chesscom-username"
                type="text"
                value={chessComUsername}
                onChange={(event) => updateChessComUsername(event.target.value)}
                placeholder="needed for URL import"
                disabled={isAnalyzing}
              />
            </div>
            <div className="control-row">
              <label htmlFor="depth">Depth {depth}</label>
              <input
                id="depth"
                type="range"
                min="6"
                max="14"
                value={depth}
                onChange={(event) => setDepth(Number(event.target.value))}
                disabled={isAnalyzing}
              />
            </div>
            <div className="button-row">
              <button
                type="button"
                className="command"
                onClick={() => {
                  setPgn(samplePgn);
                  setSourceInfo(null);
                }}
              >
                <Sparkles size={17} />
                Sample
              </button>
              <button type="button" className="command primary" onClick={() => void runReview()} disabled={isAnalyzing}>
                <Activity size={17} />
                Review
              </button>
            </div>
            <div className="status-block">
              <div className="status-line">
                <span>{status}</span>
                <strong>{progress}%</strong>
              </div>
              <div className="progress-track" aria-hidden="true">
                <span style={{ width: `${progress}%` }} />
              </div>
              {error ? <p className="error-text">{error}</p> : null}
            </div>
          </aside>

          <section className="board-panel" aria-label="Board">
            <div className="board-wrap">
              <Chessboard
                options={{
                  id: 'review-board',
                  position: boardFen,
                  boardOrientation: orientation,
                  allowDragging: false,
                  showAnimations: true,
                  arrows,
                  boardStyle: {
                    borderRadius: '8px',
                    boxShadow: '0 20px 60px rgba(17, 24, 39, 0.24)',
                  },
                  lightSquareStyle: { backgroundColor: '#e7dcc7' },
                  darkSquareStyle: { backgroundColor: '#52715f' },
                  darkSquareNotationStyle: { color: '#f4ead7' },
                  lightSquareNotationStyle: { color: '#314337' },
                }}
              />
            </div>
            <div className="board-controls" aria-label="Position controls">
              <button
                type="button"
                className="icon-button"
                onClick={() => step(-1)}
                disabled={!summary?.moves.length}
                aria-label="Previous move"
                title="Previous move"
              >
                <ChevronLeft size={20} />
              </button>
              <div className="segmented">
                <button
                  type="button"
                  className={positionMode === 'before' ? 'active' : ''}
                  onClick={() => setPositionMode('before')}
                >
                  Before
                </button>
                <button
                  type="button"
                  className={positionMode === 'after' ? 'active' : ''}
                  onClick={() => setPositionMode('after')}
                >
                  After
                </button>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={() => step(1)}
                disabled={!summary?.moves.length}
                aria-label="Next move"
                title="Next move"
              >
                <ChevronRight size={20} />
              </button>
            </div>
          </section>

          <aside className="review-panel" aria-label="Review feedback">
            <SourcePanel sourceInfo={sourceInfo} />
            <SummaryPanel summary={summary} />
            <MoveDetail move={activeMove} />
            <MoveList
              movePairs={movePairs}
              activeIndex={activeIndex}
              onSelect={setActiveIndex}
            />
          </aside>
        </div>
      </section>
    </main>
  );
}

function SourcePanel({
  sourceInfo,
}: {
  sourceInfo: ChessComImportResult | null;
}) {
  if (!sourceInfo?.source && !sourceInfo?.extractionMethod) return null;

  const completion =
    sourceInfo.completionState === 'live'
      ? 'Current game'
      : sourceInfo.completionState === 'complete'
        ? 'Completed game'
        : 'Game';

  return (
    <section className="source-panel" aria-label="Imported game source">
      <div>
        <span>{completion}</span>
        <strong>{sourceInfo.extractionMethod ?? 'Imported game'}</strong>
      </div>
      {sourceInfo.source ? (
        <a href={sourceInfo.source} target="_blank" rel="noreferrer">
          <ExternalLink size={15} />
          Source
        </a>
      ) : null}
    </section>
  );
}

function SummaryPanel({ summary }: { summary: ReviewSummary | null }) {
  return (
    <section className="summary-strip" aria-label="Summary">
      <div>
        <span>White</span>
        <strong>{summary ? `${summary.whiteAccuracy}%` : '-'}</strong>
      </div>
      <div>
        <span>Black</span>
        <strong>{summary ? `${summary.blackAccuracy}%` : '-'}</strong>
      </div>
      <div>
        <span>Result</span>
        <strong>{summary?.result ?? '-'}</strong>
      </div>
    </section>
  );
}

function MoveDetail({ move }: { move: ReviewMove | null }) {
  if (!move) {
    return (
      <section className="move-detail empty">
        <Target size={28} />
        <span>No review yet</span>
      </section>
    );
  }

  return (
    <section className="move-detail">
      <div className="detail-heading">
        <div>
          <span className={`badge ${move.classification}`}>
            {classificationLabels[move.classification]}
          </span>
          <h2>
            {move.moveNumber}
            {move.color === 'w' ? '.' : '...'} {move.san}
          </h2>
        </div>
        <div className="eval-stack">
          <span>{scoreLabel(move.evalBefore)}</span>
          <strong>{scoreLabel(move.evalAfter)}</strong>
        </div>
      </div>
      <p>{move.note}</p>
      <div className="detail-grid">
        <div>
          <span>Best</span>
          <strong>{move.bestMoveSan}</strong>
        </div>
        <div>
          <span>Loss</span>
          <strong>{(move.loss / 100).toFixed(1)}</strong>
        </div>
        <div>
          <span>Depth</span>
          <strong>{move.depth || '-'}</strong>
        </div>
      </div>
      <div className="line-box">
        <span>Line</span>
        <strong>{formatPv(move.before, move.pv)}</strong>
      </div>
    </section>
  );
}

function MoveList({
  movePairs,
  activeIndex,
  onSelect,
}: {
  movePairs: Array<{ number: number; white?: ReviewMove; black?: ReviewMove }>;
  activeIndex: number;
  onSelect: (index: number) => void;
}) {
  return (
    <section className="move-list" aria-label="Move list">
      <div className="panel-header">
        <BarChart3 size={18} />
        <span>Moves</span>
      </div>
      <div className="move-table">
        {movePairs.length === 0 ? (
          <p className="muted">Awaiting analysis</p>
        ) : (
          movePairs.map((pair) => (
            <div className="move-row" key={pair.number}>
              <span className="move-number">{pair.number}</span>
              <MoveButton move={pair.white} activeIndex={activeIndex} onSelect={onSelect} />
              <MoveButton move={pair.black} activeIndex={activeIndex} onSelect={onSelect} />
            </div>
          ))
        )}
      </div>
    </section>
  );
}

function MoveButton({
  move,
  activeIndex,
  onSelect,
}: {
  move?: ReviewMove;
  activeIndex: number;
  onSelect: (index: number) => void;
}) {
  if (!move) return <span />;

  return (
    <button
      type="button"
      className={`move-chip ${move.classification} ${activeIndex === move.ply - 1 ? 'active' : ''}`}
      onClick={() => onSelect(move.ply - 1)}
    >
      <span>{move.san}</span>
      <i>{classificationLabels[move.classification]}</i>
    </button>
  );
}

function pairMoves(moves: ReviewMove[]) {
  const pairs: Array<{ number: number; white?: ReviewMove; black?: ReviewMove }> = [];

  moves.forEach((move) => {
    const existing = pairs.find((pair) => pair.number === move.moveNumber);
    const pair = existing ?? { number: move.moveNumber };
    if (move.color === 'w') pair.white = move;
    else pair.black = move;
    if (!existing) pairs.push(pair);
  });

  return pairs;
}

function formatPv(fen: string, pv: string[]): string {
  if (pv.length === 0) return 'n/a';
  const moves = pv.slice(0, 5).map((uci, index) => {
    if (index === 0) return uciToSan(fen, uci);
    return uci;
  });
  return moves.join(' ');
}

export default App;
