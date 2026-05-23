import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Chess } from 'chess.js';
import { Chessboard, type Arrow } from 'react-chessboard';
import {
  Activity,
  BarChart3,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  ClipboardPaste,
  ExternalLink,
  HelpCircle,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Target,
  XCircle,
} from 'lucide-react';
import './App.css';
import {
  classifyMove,
  isKnownBookMove,
  moveToUci,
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

type SandboxState = {
  fen: string;
  originIndex: number;
  replyMove?: string;
  replySan?: string;
  status: string;
  moves: string[];
};

const classificationLabels: Record<MoveClassification, string> = {
  book: 'Book',
  brilliant: 'Brilliant',
  best: 'Best',
  great: 'Great',
  excellent: 'Excellent',
  good: 'Good',
  inaccuracy: 'Inaccuracy',
  mistake: 'Mistake',
  blunder: 'Blunder',
  'missed mate': 'Missed mate',
};

const classificationTone: Record<MoveClassification, string> = {
  book: 'book',
  brilliant: 'brilliant',
  best: 'best',
  great: 'great',
  excellent: 'excellent',
  good: 'good',
  inaccuracy: 'inaccuracy',
  mistake: 'mistake',
  blunder: 'blunder',
  'missed mate': 'blunder',
};

const defaultActualArrowColor = '#f0a000';
const defaultBestArrowColor = '#2563eb';
const actualArrowColorKey = 'chess-feedback:actual-arrow-color';
const bestArrowColorKey = 'chess-feedback:best-arrow-color';

const reviewArrowOptions = {
  color: defaultActualArrowColor,
  secondaryColor: defaultBestArrowColor,
  tertiaryColor: '#ff4d4d',
  arrowLengthReducerDenominator: 7,
  sameTargetArrowLengthReducerDenominator: 4,
  arrowWidthDenominator: 5.4,
  activeArrowWidthMultiplier: 1,
  opacity: 0.88,
  activeOpacity: 0.88,
  arrowStartOffset: 0.12,
};

function ClassificationIcon({ classification }: { classification: MoveClassification }) {
  if (classification === 'book') return <BookOpen size={18} />;
  if (
    classification === 'brilliant' ||
    classification === 'best' ||
    classification === 'great' ||
    classification === 'excellent' ||
    classification === 'good'
  ) {
    return <CheckCircle2 size={18} />;
  }
  if (classification === 'inaccuracy') return <HelpCircle size={18} />;
  return <XCircle size={18} />;
}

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
  const [isPlaying, setIsPlaying] = useState(false);
  const [reviewPhase, setReviewPhase] = useState<'before' | 'played' | 'recommendation'>('recommendation');
  const [orientation, setOrientation] = useState<'white' | 'black'>('white');
  const [manualOrientation, setManualOrientation] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sandbox, setSandbox] = useState<SandboxState | null>(null);
  const [selectedSquare, setSelectedSquare] = useState<string | null>(null);
  const [actualArrowColor, setActualArrowColor] = useState(
    () => window.localStorage.getItem(actualArrowColorKey) ?? defaultActualArrowColor,
  );
  const [bestArrowColor, setBestArrowColor] = useState(
    () => window.localStorage.getItem(bestArrowColorKey) ?? defaultBestArrowColor,
  );
  const [status, setStatus] = useState('Ready');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const engineRef = useRef<StockfishEngine | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const autoStartedRef = useRef(false);

  const activeMove = summary?.moves[activeIndex] ?? null;
  const arrowOptions = useMemo(
    () => ({
      ...reviewArrowOptions,
      color: actualArrowColor,
      secondaryColor: bestArrowColor,
    }),
    [actualArrowColor, bestArrowColor],
  );
  const sandboxReplyArrow = useMemo<Arrow | null>(
    () =>
      sandbox?.replyMove && sandbox.replyMove.length >= 4
        ? {
            startSquare: sandbox.replyMove.slice(0, 2),
            endSquare: sandbox.replyMove.slice(2, 4),
            color: bestArrowColor,
          }
        : null,
    [bestArrowColor, sandbox?.replyMove],
  );
  const boardFen =
    sandbox?.fen ??
    (activeMove && reviewPhase !== 'before'
      ? activeMove.after
      : activeMove?.before ?? parsedGame?.startingFen ?? undefined);
  const movePairs = useMemo(() => pairMoves(summary?.moves ?? []), [summary]);
  const reviewTitle = summary
    ? `${summary.white} vs ${summary.black}`
    : 'Local Chess Review';
  const summaryWhite = summary?.white;
  const summaryBlack = summary?.black;
  const topSide = orientation === 'white' ? 'black' : 'white';
  const bottomSide = orientation === 'white' ? 'white' : 'black';
  const detectedUsername = useMemo(
    () => detectReviewUsername(chessComUsername, sourceInfo),
    [chessComUsername, sourceInfo],
  );

  const arrows = useMemo<Arrow[]>(() => {
    if (sandbox) return sandboxReplyArrow ? [sandboxReplyArrow] : [];
    if (!activeMove || reviewPhase === 'before') return [];
    const actualUci = `${activeMove.from}${activeMove.to}`;
    const moveArrow: Arrow = {
      startSquare: activeMove.from,
      endSquare: activeMove.to,
      color: activeMove.bestMove === actualUci ? bestArrowColor : actualArrowColor,
    };

    const bestArrow =
      activeMove.bestMove.length >= 4 && activeMove.bestMove !== actualUci
        ? {
            startSquare: activeMove.bestMove.slice(0, 2),
            endSquare: activeMove.bestMove.slice(2, 4),
            color: bestArrowColor,
          }
        : null;
    return bestArrow ? [moveArrow, bestArrow] : [moveArrow];
  }, [activeMove, actualArrowColor, bestArrowColor, reviewPhase, sandbox, sandboxReplyArrow]);

  const squareStyles = useMemo<Record<string, CSSProperties>>(() => {
    const styles: Record<string, CSSProperties> = {};

    if (sandboxReplyArrow) {
      styles[sandboxReplyArrow.startSquare] = {
        background: 'linear-gradient(135deg, rgba(255,253,245,.18), rgba(23,34,29,.08))',
        boxShadow: 'inset 0 0 0 3px rgba(17, 24, 39, 0.62)',
      };
      styles[sandboxReplyArrow.endSquare] = {
        background: 'linear-gradient(135deg, rgba(255,253,245,.24), rgba(23,34,29,.1))',
        boxShadow: 'inset 0 0 0 3px rgba(17, 24, 39, 0.72)',
      };
    } else if (activeMove) {
      const actualUci = `${activeMove.from}${activeMove.to}`;
      styles[activeMove.from] = {
        background: 'linear-gradient(135deg, rgba(240,160,0,.55), rgba(240,160,0,.24))',
        boxShadow: 'inset 0 0 0 2px rgba(117, 67, 0, 0.5)',
      };
      styles[activeMove.to] = {
        background: 'linear-gradient(135deg, rgba(240,160,0,.66), rgba(240,160,0,.3))',
        boxShadow: 'inset 0 0 0 2px rgba(117, 67, 0, 0.6)',
      };

      if (
        reviewPhase !== 'before' &&
        activeMove.bestMove.length >= 4 &&
        activeMove.bestMove !== actualUci
      ) {
        styles[activeMove.bestMove.slice(0, 2)] = {
          background: 'linear-gradient(135deg, rgba(255,253,245,.18), rgba(23,34,29,.08))',
          boxShadow: 'inset 0 0 0 3px rgba(17, 24, 39, 0.62)',
        };
        styles[activeMove.bestMove.slice(2, 4)] = {
          background: 'linear-gradient(135deg, rgba(255,253,245,.24), rgba(23,34,29,.1))',
          boxShadow: 'inset 0 0 0 3px rgba(17, 24, 39, 0.72)',
        };
      }
    }

    if (selectedSquare) {
      const existing = styles[selectedSquare];
      styles[selectedSquare] = {
        ...existing,
        background: existing?.background ?? 'rgba(255,253,245,.22)',
        boxShadow: [
          existing?.boxShadow,
          'inset 0 0 0 4px rgba(255, 253, 245, 0.95)',
          'inset 0 0 0 7px rgba(23, 34, 29, 0.88)',
        ].filter(Boolean).join(', '),
      };
    }

    return styles;
  }, [activeMove, reviewPhase, sandboxReplyArrow, selectedSquare]);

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
      setSandbox(null);
      setSelectedSquare(null);
      setManualOrientation(false);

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
        reviewed.push(classifyMove({
          ply: index + 1,
          move,
          before,
          after,
          clockAfter: parsed.moveClocks[index],
          bookMove: isKnownBookMove(parsed.moves.slice(0, index + 1).map(moveToUci)),
        }));

        setProgress(Math.round(((index + 1) / total) * 100));
        setReviewPhase('before');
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
    if (!summaryWhite || !summaryBlack || manualOrientation || !detectedUsername) return;

    const user = normalizeUsername(detectedUsername);
    if (normalizeUsername(summaryBlack) === user) setOrientation('black');
    if (normalizeUsername(summaryWhite) === user) setOrientation('white');
  }, [detectedUsername, manualOrientation, summaryBlack, summaryWhite]);

  useEffect(() => {
    const importedGame = importedGameRef.current;
    if (!importedGame || autoStartedRef.current) return;

    autoStartedRef.current = true;
    clearImportedGameHash();

    if (importedGame.autoAnalyze !== false) {
      void runReview(importedGame.pgn, sourceInfo);
    }
  }, [runReview, sourceInfo]);

  useEffect(() => {
    if (!isPlaying || !summary?.moves.length) return;

    const intervalId = window.setInterval(() => {
      setActiveIndex((current) => {
        if (current >= summary.moves.length - 1) {
          setIsPlaying(false);
          return current;
        }

        setReviewPhase('before');
        return current + 1;
      });
    }, 850);

    return () => window.clearInterval(intervalId);
  }, [isPlaying, summary]);

  useEffect(() => {
    if (!activeMove) return;

    const playedTimer = window.setTimeout(() => setReviewPhase('played'), 80);
    const recommendationTimer = window.setTimeout(() => setReviewPhase('recommendation'), 220);

    return () => {
      window.clearTimeout(playedTimer);
      window.clearTimeout(recommendationTimer);
    };
  }, [activeMove]);

  function updateChessComUsername(value: string) {
    setChessComUsername(value);
    window.localStorage.setItem('chess-feedback:chess-com-username', value.trim().replace(/^@/, ''));
  }

  function updateActualArrowColor(value: string) {
    setActualArrowColor(value);
    window.localStorage.setItem(actualArrowColorKey, value);
  }

  function updateBestArrowColor(value: string) {
    setBestArrowColor(value);
    window.localStorage.setItem(bestArrowColorKey, value);
  }

  function resetArrowColors() {
    updateActualArrowColor(defaultActualArrowColor);
    updateBestArrowColor(defaultBestArrowColor);
  }

  function stopReview() {
    abortRef.current?.abort();
  }

  function flipBoard() {
    setManualOrientation(true);
    setOrientation((current) => (current === 'white' ? 'black' : 'white'));
  }

  function step(delta: number) {
    if (!summary?.moves.length) return;
    setIsPlaying(false);
    setSandbox(null);
    setSelectedSquare(null);
    setReviewPhase('before');
    setActiveIndex((current) =>
      Math.max(0, Math.min(summary.moves.length - 1, current + delta)),
    );
  }

  function jumpTo(index: number) {
    if (!summary?.moves.length) return;
    setIsPlaying(false);
    setSandbox(null);
    setSelectedSquare(null);
    setReviewPhase('before');
    setActiveIndex(Math.max(0, Math.min(summary.moves.length - 1, index)));
  }

  async function analyzeSandboxReply(fen: string) {
    setSandbox((current) =>
      current?.fen === fen ? { ...current, status: 'Checking engine reply...' } : current,
    );

    try {
      const engine = engineRef.current ?? new StockfishEngine();
      engineRef.current = engine;
      const analysis = await engine.analyze(fen, depth);
      const replyMove = analysis.bestMove && analysis.bestMove !== '(none)' ? analysis.bestMove : undefined;
      const replySan = replyMove ? uciToSan(fen, replyMove) : null;
      setSandbox((current) =>
        current?.fen === fen
          ? {
              ...current,
              replyMove,
              replySan: replySan ?? undefined,
              status: replySan ? `Engine reply: ${replySan}` : 'No engine reply found',
            }
          : current,
      );
    } catch (caught) {
      setSandbox((current) =>
        current?.fen === fen
          ? {
              ...current,
              status: caught instanceof Error ? caught.message : 'Could not analyze this line.',
            }
          : current,
      );
    }
  }

  function tryBestMove(move: ReviewMove) {
    const game = new Chess(move.before);
    const played = safeMove(game, {
      from: move.bestMove.slice(0, 2),
      to: move.bestMove.slice(2, 4),
      promotion: move.bestMove.slice(4, 5) || 'q',
    });

    if (!played) return;

    const fen = game.fen();
    setIsPlaying(false);
    setSelectedSquare(null);
    setReviewPhase('recommendation');
    setSandbox({
      fen,
      originIndex: move.ply - 1,
      status: `Trying ${move.bestMoveSan}`,
      moves: [move.bestMoveSan],
    });
    void analyzeSandboxReply(fen);
  }

  function playSandboxReply() {
    if (!sandbox?.replyMove) return;

    const game = new Chess(sandbox.fen);
    const moved = safeMove(game, {
      from: sandbox.replyMove.slice(0, 2),
      to: sandbox.replyMove.slice(2, 4),
      promotion: sandbox.replyMove.slice(4, 5) || 'q',
    });

    if (!moved) return;

    const fen = game.fen();
    setSelectedSquare(null);
    setSandbox({
      fen,
      originIndex: sandbox.originIndex,
      status: `Played ${moved.san}`,
      moves: [...sandbox.moves, moved.san],
    });
    void analyzeSandboxReply(fen);
  }

  function dropSandboxPiece({
    sourceSquare,
    targetSquare,
  }: {
    sourceSquare: string;
    targetSquare: string | null;
  }) {
    if (!targetSquare || !boardFen) return false;

    const game = new Chess(sandbox?.fen ?? boardFen);
    const moved = safeMove(game, {
      from: sourceSquare,
      to: targetSquare,
      promotion: 'q',
    });

    if (!moved) return false;

    const fen = game.fen();
    setIsPlaying(false);
    setReviewPhase('recommendation');
    setSelectedSquare(null);
    setSandbox({
      fen,
      originIndex: sandbox?.originIndex ?? activeIndex,
      status: `Played ${moved.san}`,
      moves: [...(sandbox?.moves ?? []), moved.san],
    });
    void analyzeSandboxReply(fen);
    return true;
  }

  function exitSandbox() {
    setSandbox(null);
    setSelectedSquare(null);
    setReviewPhase('recommendation');
    setActiveIndex(sandbox?.originIndex ?? activeIndex);
  }

  function selectSquare(square: string | null) {
    setSelectedSquare(square);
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
              className="command"
              onClick={flipBoard}
              aria-label="Flip board"
              title="Flip board"
            >
              <RotateCcw size={18} />
              Flip
            </button>
            <button
              type="button"
              className={`command ${settingsOpen ? 'active' : ''}`}
              onClick={() => setSettingsOpen((current) => !current)}
              aria-expanded={settingsOpen}
              aria-label="Toggle settings"
              title="Settings"
            >
              <SlidersHorizontal size={18} />
              Settings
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

        <div className={`workspace-grid ${settingsOpen ? 'settings-open' : ''}`}>
          {settingsOpen ? (
            <aside className="input-panel" aria-label="Settings and PGN input">
              <details className="pgn-drawer">
                <summary>
                  <span className="panel-header">
                    <ClipboardPaste size={18} />
                    <span>PGN source</span>
                  </span>
                  <ChevronRight size={17} />
                </summary>
                <textarea
                  value={pgn}
                  onChange={(event) => {
                    setPgn(event.target.value);
                    setSourceInfo(null);
                  }}
                  spellCheck={false}
                  aria-label="PGN or Chess.com URL"
                />
              </details>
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
              <div className="color-settings" aria-label="Arrow colors">
                <label htmlFor="actual-arrow-color">
                  <span>Played arrow</span>
                  <input
                    id="actual-arrow-color"
                    type="color"
                    value={actualArrowColor}
                    onChange={(event) => updateActualArrowColor(event.target.value)}
                  />
                </label>
                <label htmlFor="best-arrow-color">
                  <span>Engine arrow</span>
                  <input
                    id="best-arrow-color"
                    type="color"
                    value={bestArrowColor}
                    onChange={(event) => updateBestArrowColor(event.target.value)}
                  />
                </label>
                <button type="button" className="reset-colors" onClick={resetArrowColors}>
                  Reset colours
                </button>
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
          ) : null}

          <section className="board-panel" aria-label="Board">
            {sandbox ? (
              <div className="sandbox-banner">
                <div className="sandbox-copy">
                  <span className="sandbox-kicker">Analysis sandbox</span>
                  <strong>{sandbox.status}</strong>
                  <span>
                    Diverged at move {sandbox.originIndex + 1}
                    {sandbox.moves.length ? `: ${sandbox.moves.join(' ')}` : ''}
                  </span>
                </div>
                <div className="sandbox-actions">
                  <button
                    type="button"
                    className="command"
                    onClick={playSandboxReply}
                    disabled={!sandbox.replyMove}
                  >
                    <Play size={16} />
                    Play reply
                  </button>
                  <button type="button" className="command" onClick={exitSandbox}>
                    Back to game
                  </button>
                </div>
              </div>
            ) : null}
            <PlayerStrip
              side={topSide}
              position="top"
              summary={summary}
              activeIndex={activeIndex}
            />
            <div className="board-wrap">
              <Chessboard
                key={`${activeIndex}-${activeMove?.ply ?? 'start'}`}
                options={{
                  id: 'review-board',
                  position: boardFen,
                  boardOrientation: orientation,
                  allowDragging: Boolean(boardFen && !isAnalyzing),
                  allowDrawingArrows: false,
                  showAnimations: true,
                  arrows,
                  arrowOptions,
                  squareStyles,
                  onPieceDrop: dropSandboxPiece,
                  onPieceClick: ({ square }) => selectSquare(square),
                  onSquareClick: ({ square }) => selectSquare(square),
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
            <PlayerStrip
              side={bottomSide}
              position="bottom"
              summary={summary}
              activeIndex={activeIndex}
            />
            <div className="board-controls" aria-label="Position controls">
              <button
                type="button"
                className="icon-button"
                onClick={() => jumpTo(0)}
                disabled={!summary?.moves.length}
                aria-label="Go to start"
                title="Go to start"
              >
                <ChevronsLeft size={20} />
              </button>
              <button
                type="button"
                className="icon-button"
                onClick={() => step(-1)}
                disabled={!summary?.moves.length || activeIndex === 0}
                aria-label="Previous move"
                title="Previous move"
              >
                <ChevronLeft size={20} />
              </button>
              <button
                type="button"
                className="icon-button play-control"
                onClick={() => setIsPlaying((current) => !current)}
                disabled={!summary?.moves.length || activeIndex >= (summary?.moves.length ?? 0) - 1}
                aria-label={isPlaying ? 'Pause playback' : 'Play moves'}
                title={isPlaying ? 'Pause' : 'Play'}
              >
                {isPlaying ? <Pause size={20} /> : <Play size={20} />}
              </button>
              <button
                type="button"
                className="icon-button"
                onClick={() => step(1)}
                disabled={!summary?.moves.length || activeIndex >= summary.moves.length - 1}
                aria-label="Next move"
                title="Next move"
              >
                <ChevronRight size={20} />
              </button>
              <button
                type="button"
                className="icon-button"
                onClick={() => jumpTo((summary?.moves.length ?? 1) - 1)}
                disabled={!summary?.moves.length}
                aria-label="Go to end"
                title="Go to end"
              >
                <ChevronsRight size={20} />
              </button>
            </div>
          </section>

          <aside className="review-panel" aria-label="Review feedback">
            <SourcePanel sourceInfo={sourceInfo} />
            <OpeningPanel summary={summary} />
            <SummaryPanel summary={summary} />
            <MoveDetail
              move={activeMove}
              canGoNext={Boolean(summary?.moves.length && activeIndex < summary.moves.length - 1)}
              onNext={() => step(1)}
              onTryBest={tryBestMove}
            />
            <EvalGraph
              moves={summary?.moves ?? []}
              activeIndex={activeIndex}
              onSelect={(index) => {
                setReviewPhase('before');
                setActiveIndex(index);
                setIsPlaying(false);
              }}
            />
            <MoveList
              movePairs={movePairs}
              activeIndex={activeIndex}
              onSelect={(index) => {
                setReviewPhase('before');
                setActiveIndex(index);
                setIsPlaying(false);
              }}
            />
          </aside>
        </div>
      </section>
    </main>
  );
}

function PlayerStrip({
  side,
  position,
  summary,
  activeIndex,
}: {
  side: 'white' | 'black';
  position: 'top' | 'bottom';
  summary: ReviewSummary | null;
  activeIndex: number;
}) {
  const name = side === 'white' ? summary?.white : summary?.black;
  const elo = side === 'white' ? summary?.whiteElo : summary?.blackElo;
  const clock = summary ? clockBeforeMove(summary, side, activeIndex) : '--:--';
  const isActive = summary?.moves[activeIndex]?.color === (side === 'white' ? 'w' : 'b');

  return (
    <div className={`player-strip ${side} ${position} ${isActive ? 'active' : ''}`}>
      <div className="player-avatar" aria-hidden="true">
        {side === 'white' ? '♙' : '♟'}
      </div>
      <div className="player-meta">
        <strong>
          {name ?? (side === 'white' ? 'White' : 'Black')}
          {elo ? <span>({elo})</span> : null}
        </strong>
          <small>{side === 'white' ? 'White to move' : 'Black to move'}</small>
      </div>
      <div className="clock-pill">{clock}</div>
    </div>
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

function OpeningPanel({ summary }: { summary: ReviewSummary | null }) {
  if (!summary?.opening && !summary?.eco && !summary?.timeControl) return null;

  return (
    <section className="opening-panel" aria-label="Game information">
      <div>
        <span>Opening</span>
        <strong>{summary.opening ?? 'Unknown opening'}</strong>
      </div>
      <dl>
        <div>
          <dt>ECO</dt>
          <dd>{summary.eco ?? '-'}</dd>
        </div>
        <div>
          <dt>Time</dt>
          <dd>{formatTimeControl(summary.timeControl)}</dd>
        </div>
      </dl>
    </section>
  );
}

function MoveDetail({
  move,
  canGoNext,
  onNext,
  onTryBest,
}: {
  move: ReviewMove | null;
  canGoNext: boolean;
  onNext: () => void;
  onTryBest: (move: ReviewMove) => void;
}) {
  if (!move) {
    return (
      <section className="move-detail empty">
        <Target size={28} />
        <span>No review yet</span>
      </section>
    );
  }

  const tone = classificationTone[move.classification];
  const bestIsPlayed = move.bestMoveSan === move.san || move.classification === 'best';

  return (
    <section className={`move-detail ${tone}`}>
      <div className="detail-heading">
        <div>
          <span className={`badge ${tone}`}>
            <ClassificationIcon classification={move.classification} />
            {classificationLabels[move.classification]}
          </span>
          <h2>
            {move.moveNumber}
            {move.color === 'w' ? '.' : '...'} {move.san}
          </h2>
        </div>
        <div className="eval-stack">
          <span>Eval</span>
          <strong>{scoreLabel(move.evalAfter)}</strong>
        </div>
      </div>
      <p>{move.note}</p>
      <div className="review-actions">
        {bestIsPlayed ? (
          <div className="best-callout">
            <Target size={17} />
            Engine liked this move
          </div>
        ) : (
          <button type="button" className="best-callout" onClick={() => onTryBest(move)}>
            <Target size={17} />
            Try {move.bestMoveSan}
          </button>
        )}
        <button type="button" className="command primary" onClick={onNext} disabled={!canGoNext}>
          <ChevronRight size={18} />
          Next
        </button>
      </div>
    </section>
  );
}

function EvalGraph({
  moves,
  activeIndex,
  onSelect,
}: {
  moves: ReviewMove[];
  activeIndex: number;
  onSelect: (index: number) => void;
}) {
  const width = 420;
  const height = 118;
  const padding = 10;
  const values = moves.map((move) => clampEval(move.evalAfter));
  const points = values.map((value, index) => {
    const x = moves.length <= 1 ? padding : padding + (index / (moves.length - 1)) * (width - padding * 2);
    const y = padding + ((600 - value) / 1200) * (height - padding * 2);
    return { x, y, move: moves[index] };
  });
  const line = points.map((point) => `${point.x},${point.y}`).join(' ');
  const activePoint = points[activeIndex];

  return (
    <section className="eval-graph" aria-label="Evaluation graph">
      <div className="panel-header">
        <BarChart3 size={18} />
        <span>Evaluation</span>
      </div>
      {moves.length === 0 ? (
        <p className="muted">Graph appears as moves are analyzed</p>
      ) : (
        <svg className="eval-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Clickable engine evaluation graph">
          <rect x="0" y="0" width={width} height={height / 2} className="graph-white" />
          <rect x="0" y={height / 2} width={width} height={height / 2} className="graph-black" />
          <line x1="0" y1={height / 2} x2={width} y2={height / 2} className="graph-zero" />
          <polyline points={line} className="graph-line" />
          {activePoint ? (
            <line x1={activePoint.x} y1="0" x2={activePoint.x} y2={height} className="graph-active-line" />
          ) : null}
          {points.map((point, index) => (
            <g
              key={`${point.move.ply}-${point.move.san}`}
              role="button"
              tabIndex={0}
              onClick={() => onSelect(index)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') onSelect(index);
              }}
            >
              <circle
                cx={point.x}
                cy={point.y}
                r={activeIndex === index ? 5.5 : 4}
                className={`graph-dot ${classificationTone[point.move.classification]} ${activeIndex === index ? 'active' : ''}`}
              />
            </g>
          ))}
        </svg>
      )}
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
        <Target size={18} />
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
      className={`move-chip ${classificationTone[move.classification]} ${activeIndex === move.ply - 1 ? 'active' : ''}`}
      onClick={() => onSelect(move.ply - 1)}
    >
      <span>{move.san}</span>
      <i>{classificationLabels[move.classification]}</i>
    </button>
  );
}

function clampEval(value: number | null) {
  if (value === null) return 0;
  if (Math.abs(value) > 90000) return value > 0 ? 600 : -600;
  return Math.max(-600, Math.min(600, value));
}

function clockBeforeMove(summary: ReviewSummary, side: 'white' | 'black', activeIndex: number) {
  const activePly = summary.moves[activeIndex]?.ply ?? 1;
  const color = side === 'white' ? 'w' : 'b';
  const latestClock = [...summary.moves]
    .reverse()
    .find((move) => move.color === color && move.ply < activePly)?.clockAfter;

  return formatClock(latestClock ?? initialClock(summary.timeControl));
}

function initialClock(timeControl?: string) {
  const seconds = Number(String(timeControl ?? '').split('+')[0]);
  if (!Number.isFinite(seconds) || seconds <= 0) return undefined;
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function formatClock(clock?: string) {
  if (!clock) return '--:--';
  const parts = clock.split(':').map((part) => Number(part));
  if (parts.length === 3) {
    const [, minutes, seconds] = parts;
    return `${minutes}:${String(Math.floor(seconds)).padStart(2, '0')}`;
  }

  if (parts.length === 2) {
    const [minutes, seconds] = parts;
    return `${minutes}:${String(Math.floor(seconds)).padStart(2, '0')}`;
  }

  return clock;
}

function formatTimeControl(timeControl?: string) {
  if (!timeControl) return '-';
  const [base, increment] = timeControl.split('+');
  const seconds = Number(base);
  if (!Number.isFinite(seconds)) return timeControl;
  const label = `${Math.floor(seconds / 60)} min`;
  return increment ? `${label} + ${increment}s` : label;
}

function detectReviewUsername(username: string, sourceInfo: ChessComImportResult | null) {
  const explicit = normalizeUsername(username);
  if (explicit) return explicit;

  const archiveUser = sourceInfo?.extractionMethod.match(
    /Chess\.com public archive\s+([A-Za-z0-9_-]{3,25})\s+\d{4}\//i,
  )?.[1];

  return archiveUser ? normalizeUsername(archiveUser) : '';
}

function normalizeUsername(value: string) {
  return value.trim().replace(/^@/, '').toLowerCase();
}

function safeMove(game: Chess, move: { from: string; to: string; promotion?: string }) {
  try {
    return game.move(move);
  } catch {
    return null;
  }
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

export default App;
