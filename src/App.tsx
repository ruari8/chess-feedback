import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Chess, type Square } from 'chess.js';
import { Chessboard, defaultArrowOptions, type Arrow } from 'react-chessboard';
import {
  Activity,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  ClipboardPaste,
  ExternalLink,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import './App.css';
import {
  classifyMove,
  isMistake,
  moveLabel,
  moveToUci,
  openingNameFromHeaders,
  parsePgn,
  scoreLabel,
  scoreToWhiteCp,
  sideToMove,
  summarizeReview,
  uciToSan,
  winChanceFor,
  type Color,
  type ParsedGame,
  type ReviewMove,
} from './chessReview';
import { Engine, EnginePool, isAbortError, type EngineAnalysis } from './engine';
import { loadOpeningBook, type OpeningBook } from './openings';
import { loadReview, reviewCacheKey, saveReview } from './reviewCache';
import { useEngineAnalysis } from './useEngineAnalysis';
import { samplePgn } from './sampleGame';
import { clearImportedGameHash, readImportedGame } from './importPayload';
import { importChessComGame, parseChessComGameUrl, type ChessComImportResult } from './chessComImport';
import { EvalBar } from './components/EvalBar';
import { EvalGraph } from './components/EvalGraph';
import { ExploreCard } from './components/ExploreCard';
import { explorationFen, type Exploration, type LineMove } from './exploration';
import { MoveDetail } from './components/MoveDetail';
import { MoveList } from './components/MoveList';
import { OpeningCard } from './components/OpeningCard';
import { PlayerStrip } from './components/PlayerStrip';
import { PracticeCard, type PracticeState, type PracticeStatus } from './components/PracticeCard';
import { PromotionPicker } from './components/PromotionPicker';
import { SummaryCard } from './components/SummaryCard';

type ExplorationWithReturn = Exploration & { returnPly: number };

const startFen = new Chess().fen();
const liveDepth = 18;

const defaultActualArrowColor = '#f0a000';
const defaultBestArrowColor = '#2563eb';
const actualArrowColorKey = 'chess-feedback:actual-arrow-color';
const bestArrowColorKey = 'chess-feedback:best-arrow-color';
const usernameKey = 'chess-feedback:chess-com-username';
const depthKey = 'chess-feedback:depth';

const arrowOptions = {
  ...defaultArrowOptions,
  arrowLengthReducerDenominator: 7,
  sameTargetArrowLengthReducerDenominator: 4,
  arrowWidthDenominator: 5.4,
  activeArrowWidthMultiplier: 1,
  opacity: 0.88,
  activeOpacity: 0.88,
  arrowStartOffset: 0.12,
};

const lastMoveStyle: CSSProperties = { background: 'rgba(240, 190, 60, 0.42)' };
const bestSquareStyle: CSSProperties = { boxShadow: 'inset 0 0 0 3px rgba(37, 99, 235, 0.7)' };
const hintStyle: CSSProperties = {
  background: 'rgba(37, 99, 235, 0.28)',
  boxShadow: 'inset 0 0 0 3px rgba(37, 99, 235, 0.85)',
};
const selectedStyle: CSSProperties = { background: 'rgba(30, 132, 94, 0.45)' };
const targetStyle: CSSProperties = {
  background: 'radial-gradient(circle, rgba(23, 34, 29, 0.3) 0 18%, transparent 20%)',
};
const captureTargetStyle: CSSProperties = {
  background: 'radial-gradient(circle, transparent 0 62%, rgba(23, 34, 29, 0.3) 64%)',
};

function App() {
  const [initialImportedGame] = useState(() => readImportedGame());
  const importedGameRef = useRef(initialImportedGame);
  const [pgn, setPgn] = useState(() => initialImportedGame?.pgn ?? samplePgn);
  const [chessComUsername, setChessComUsername] = useState(() => readStorage(usernameKey) ?? '');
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
  const [depth, setDepth] = useState(() => clampNumber(Number(readStorage(depthKey) ?? Number.NaN), 8, 20, 12));
  const [game, setGame] = useState<ParsedGame | null>(null);
  const [reviewed, setReviewed] = useState<ReviewMove[]>([]);
  const [book, setBook] = useState<OpeningBook | null>(null);
  const [ply, setPly] = useState(0);
  const [exploration, setExploration] = useState<ExplorationWithReturn | null>(null);
  const [practice, setPractice] = useState<PracticeState | null>(null);
  const [selection, setSelection] = useState<{ fen: string; square: string } | null>(null);
  const [promotion, setPromotion] = useState<{ fen: string; from: string; to: string } | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  /** Set when the user flips the board; otherwise the board follows their side. */
  const [orientationOverride, setOrientationOverride] = useState<'white' | 'black' | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [actualArrowColor, setActualArrowColor] = useState(
    () => readStorage(actualArrowColorKey) ?? defaultActualArrowColor,
  );
  const [bestArrowColor, setBestArrowColor] = useState(
    () => readStorage(bestArrowColorKey) ?? defaultBestArrowColor,
  );
  const [status, setStatus] = useState('Ready');
  const [error, setError] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [reviewEngine] = useState(() => new EnginePool(reviewWorkers()));
  const [liveEngine] = useState(() => new Engine());
  const abortRef = useRef<AbortController | null>(null);
  const practiceAbortRef = useRef<AbortController | null>(null);
  const autoStartedRef = useRef(false);
  const keyHandlerRef = useRef<(event: KeyboardEvent) => void>(() => undefined);

  useEffect(
    () => () => {
      reviewEngine.dispose();
      liveEngine.dispose();
    },
    [liveEngine, reviewEngine],
  );

  const totalPlies = game?.moves.length ?? 0;
  const complete = totalPlies > 0 && reviewed.length === totalPlies;
  const progress = totalPlies ? Math.round((reviewed.length / totalPlies) * 100) : 0;
  const positionAt = useCallback(
    (at: number) => (!game ? startFen : at <= 0 ? game.startingFen : game.moves[at - 1].after),
    [game],
  );

  const activeReview = ply > 0 ? (reviewed[ply - 1] ?? null) : null;
  const practiceMove =
    practice && practice.index < practice.plies.length
      ? (reviewed[practice.plies[practice.index] - 1] ?? null)
      : null;
  const exploreFen = exploration ? explorationFen(exploration) : null;
  const boardFen = practiceMove
    ? (practice?.attempt?.fen ?? practiceMove.before)
    : (exploreFen ?? positionAt(ply));
  const selectedSquare = selection?.fen === boardFen ? selection.square : null;
  const pendingPromotion = promotion?.fen === boardFen ? promotion : null;
  const interactive = !practice || (Boolean(practiceMove) && practice.status === 'solving');

  const live = useEngineAnalysis(liveEngine, practice ? null : exploreFen, {
    depth: liveDepth,
    multiPv: 3,
  });

  const white = game?.headers.White ?? 'White';
  const black = game?.headers.Black ?? 'Black';
  const detectedUsername = useMemo(
    () => detectReviewUsername(chessComUsername, sourceInfo),
    [chessComUsername, sourceInfo],
  );
  const knownColor: Color | null = !detectedUsername
    ? null
    : normalizeUsername(white) === detectedUsername
      ? 'w'
      : normalizeUsername(black) === detectedUsername
        ? 'b'
        : null;
  const orientation = orientationOverride ?? (knownColor === 'b' ? 'black' : 'white');
  const userColor: Color = knownColor ?? (orientation === 'white' ? 'w' : 'b');

  const summary = useMemo(() => (game ? summarizeReview(game, reviewed) : null), [game, reviewed]);
  const openingReport = useMemo(
    () => (book && game ? book.report(game.startingFen, game.moves, userColor) : null),
    [book, game, userColor],
  );
  const practicePlies = useMemo(() => {
    const mine = reviewed.filter((move) => move.color === userColor);
    const serious = mine.filter(isMistake);
    return (serious.length ? serious : mine.filter((move) => move.classification === 'inaccuracy')).map(
      (move) => move.ply,
    );
  }, [reviewed, userColor]);

  const runReview = useCallback(
    async (pgnOverride?: string, sourceOverride?: ChessComImportResult | null) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      try {
        setError(null);
        setIsAnalyzing(true);
        setIsPlaying(false);
        setStatus('Reading game');
        setExploration(null);
        setPractice(null);
        setOrientationOverride(null);

        // Load the engines and opening book while the game is being fetched.
        const bookLoad = loadOpeningBook().catch(() => null);
        void reviewEngine.prepare().catch(() => undefined);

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
        const openingBook = await bookLoad;
        if (controller.signal.aborted) return;

        setGame(parsed);
        setBook(openingBook);
        setPly(0);

        const cacheKey = reviewCacheKey(parsed.moves.map((move) => move.san), depth);
        const cached = loadReview(cacheKey);
        if (cached?.length === parsed.moves.length) {
          setReviewed(cached);
          setStatus('Review complete');
          return;
        }

        setReviewed([]);
        const results: ReviewMove[] = [];
        // Queue the whole game up front so every engine in the pool stays busy;
        // results are still read back in move order.
        const analyses = new Map<string, Promise<EngineAnalysis>>();
        const analyze = (fen: string) => {
          let analysis = analyses.get(fen);
          if (!analysis) {
            analysis = reviewEngine.analyze(fen, { depth, multiPv: 2, signal: controller.signal });
            // Rejections are handled where each result is awaited.
            analysis.catch(() => undefined);
            analyses.set(fen, analysis);
          }
          return analysis;
        };
        parsed.moves.forEach((move) => {
          analyze(move.before);
          analyze(move.after);
        });
        let inBook = parsed.startingFen === startFen;

        for (let index = 0; index < parsed.moves.length; index += 1) {
          const move = parsed.moves[index];
          setStatus(`Analysing ${moveLabel(move.before, move.san)}`);
          const [before, after] = await Promise.all([analyze(move.before), analyze(move.after)]);
          inBook = inBook && Boolean(openingBook?.isBook(move.after));
          results.push(
            classifyMove({
              ply: index + 1,
              move,
              before,
              after,
              clockAfter: parsed.moveClocks[index],
              bookMove: inBook,
            }),
          );
          setReviewed([...results]);
        }

        saveReview(cacheKey, results);
        setStatus('Review complete');
      } catch (caught) {
        if (isAbortError(caught)) {
          setStatus('Stopped');
        } else {
          setError(caught instanceof Error ? caught.message : 'Review failed.');
          setStatus('Ready');
          setSettingsOpen(true);
        }
      } finally {
        if (abortRef.current === controller) {
          setIsAnalyzing(false);
          abortRef.current = null;
        }
      }
    },
    [chessComUsername, depth, pgn, reviewEngine],
  );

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
    if (!isPlaying) return;

    const intervalId = window.setInterval(() => {
      setPly((current) => {
        if (current >= totalPlies) {
          setIsPlaying(false);
          return current;
        }
        return current + 1;
      });
    }, 900);

    return () => window.clearInterval(intervalId);
  }, [isPlaying, totalPlies]);

  function goTo(target: number) {
    setIsPlaying(false);
    setExploration(null);
    setPractice(null);
    setPly(clampNumber(target, 0, totalPlies, 0));
  }

  function step(delta: number) {
    if (exploration) {
      setExploration({
        ...exploration,
        cursor: clampNumber(exploration.cursor + delta, 0, exploration.moves.length, 0),
      });
      return;
    }
    if (practice) return;
    goTo(ply + delta);
  }

  function exitMode() {
    if (exploration) {
      setPly(exploration.returnPly);
      setExploration(null);
    }
    if (practice) {
      practiceAbortRef.current?.abort();
      setPractice(null);
    }
  }

  /** Opens the explorer at a game position with a line of SAN or UCI moves already loaded. */
  function exploreFrom(fromPly: number, moves: string[], returnPly = ply) {
    const fen = positionAt(fromPly);
    const line = playLine(fen, moves);
    practiceAbortRef.current?.abort();
    setPractice(null);
    setIsPlaying(false);
    setExploration({
      originPly: fromPly,
      returnPly,
      startFen: fen,
      moves: line,
      cursor: Math.min(1, line.length),
    });
  }

  function exploreOpeningMove(fromPly: number, uci: string) {
    const gameMove = game?.moves[fromPly];
    if (gameMove && moveToUci(gameMove) === uci) goTo(fromPly + 1);
    else exploreFrom(fromPly, [uci], fromPly);
  }

  function playFromBoard(from: string, to: string, promotionPiece?: string): boolean {
    if (!interactive) return false;
    const board = new Chess(boardFen);
    const piece = board.get(from as Square);
    if (!piece || piece.color !== board.turn()) return false;

    const legal = board.moves({ square: from as Square, verbose: true }).filter((move) => move.to === to);
    if (legal.length === 0) return false;
    if (legal.some((move) => move.promotion) && !promotionPiece) {
      setPromotion({ fen: boardFen, from, to });
      return false;
    }

    const moved = board.move({ from, to, promotion: promotionPiece });
    const lineMove: LineMove = { san: moved.san, uci: moveToUci(moved), fen: board.fen() };
    setSelection(null);
    setPromotion(null);
    setIsPlaying(false);

    if (practice) {
      submitAttempt(lineMove);
      return true;
    }

    if (exploration) {
      const { moves, cursor } = exploration;
      const continues = moves[cursor]?.uci === lineMove.uci;
      setExploration({
        ...exploration,
        moves: continues ? moves : [...moves.slice(0, cursor), lineMove],
        cursor: cursor + 1,
      });
      return true;
    }

    // Playing the game's own next move just steps forward.
    const gameMove = game?.moves[ply];
    if (gameMove && moveToUci(gameMove) === lineMove.uci) {
      setPly(ply + 1);
      return true;
    }

    setExploration({ originPly: ply, returnPly: ply, startFen: boardFen, moves: [lineMove], cursor: 1 });
    return true;
  }

  function clickSquare(square: string) {
    if (!interactive) return;
    const board = new Chess(boardFen);

    if (selectedSquare && selectedSquare !== square) {
      const legal = board
        .moves({ square: selectedSquare as Square, verbose: true })
        .some((move) => move.to === square);
      if (legal) {
        playFromBoard(selectedSquare, square);
        return;
      }
    }

    const piece = board.get(square as Square);
    if (piece && piece.color === board.turn() && square !== selectedSquare) {
      setSelection({ fen: boardFen, square });
    } else {
      setSelection(null);
    }
  }

  function startPractice() {
    if (practicePlies.length === 0) return;
    setExploration(null);
    setIsPlaying(false);
    setOrientationOverride(userColor === 'w' ? 'white' : 'black');
    setPly(practicePlies[0] - 1);
    setPractice(newPracticeState(practicePlies));
  }

  function updatePractice(changes: Partial<PracticeState>) {
    setPractice((current) => (current ? { ...current, ...changes } : current));
  }

  function finishPuzzle(status: PracticeStatus, feedback: string, replyUci?: string) {
    setPractice((current) => {
      if (!current) return current;
      const ply = current.plies[current.index];
      const solved = status === 'correct' || status === 'revealed';
      const results =
        solved && !current.results[ply]
          ? {
              ...current.results,
              [ply]: status === 'revealed' ? ('revealed' as const) : current.struggled ? ('later' as const) : ('first' as const),
            }
          : current.results;
      return {
        ...current,
        status,
        feedback,
        replyUci,
        results,
        struggled: current.struggled || !solved,
      };
    });
  }

  function submitAttempt(attempt: LineMove) {
    const move = practiceMove;
    if (!move) return;
    updatePractice({ attempt, status: 'checking', feedback: 'Checking…', replyUci: undefined });

    if (attempt.uci === move.bestMove) {
      finishPuzzle('correct', `Yes! ${attempt.san} is the engine's top move.`);
      return;
    }
    if (attempt.uci === move.uci) {
      finishPuzzle(
        'wrong',
        `That's the move from the game.${move.reply ? ` ${move.reply} punishes it.` : ''} Look for something better.`,
        moveToUciFromSan(move.after, move.reply),
      );
      return;
    }

    practiceAbortRef.current?.abort();
    const controller = new AbortController();
    practiceAbortRef.current = controller;

    liveEngine
      .analyze(attempt.fen, { depth: Math.max(depth, 12), signal: controller.signal })
      .then((analysis) => {
        const finished = new Chess(attempt.fen);
        const whiteCp = finished.isCheckmate()
          ? move.color === 'w'
            ? 100000
            : -100000
          : finished.isDraw()
            ? 0
            : scoreToWhiteCp(analysis.lines[0]?.score, attempt.fen);
        const win = winChanceFor(move.color, whiteCp);
        const replyUci = analysis.lines[0]?.pv[0];
        const reply = replyUci ? uciToSan(attempt.fen, replyUci) : '';

        if (win >= move.winBefore - 3) {
          finishPuzzle('correct', `${attempt.san} works too. It's about as strong as ${move.bestMoveSan}.`);
        } else if (win > move.winAfter + 3) {
          finishPuzzle(
            'partial',
            `${attempt.san} is better than the game move, but there is something stronger.`,
            replyUci,
          );
        } else {
          finishPuzzle(
            'wrong',
            reply ? `${attempt.san} doesn't work: ${reply} is the answer.` : `${attempt.san} doesn't fix it.`,
            replyUci,
          );
        }
      })
      .catch((caught: unknown) => {
        if (!isAbortError(caught)) finishPuzzle('wrong', 'The engine could not check that move. Try again.');
      });
  }

  function nextPuzzle() {
    if (!practice) return;
    const index = practice.index + 1;
    if (index < practice.plies.length) setPly(practice.plies[index] - 1);
    setPractice({ ...practice, index, attempt: null, status: 'solving', feedback: '', hint: false, struggled: false, replyUci: undefined });
  }

  useEffect(() => {
    keyHandlerRef.current = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement | null;
    if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;

    if (event.key === 'ArrowLeft') step(-1);
    else if (event.key === 'ArrowRight') step(1);
    else if (event.key === 'Home' && !practice) step(exploration ? -exploration.cursor : -ply);
    else if (event.key === 'End' && !practice) step(exploration ? exploration.moves.length : totalPlies);
    else if (event.key === 'Escape') exitMode();
    else if (event.key === 'f') flipBoard();
    else return;
    event.preventDefault();
    };
  });

  useEffect(() => {
    const listener = (event: KeyboardEvent) => keyHandlerRef.current(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  function flipBoard() {
    setOrientationOverride(orientation === 'white' ? 'black' : 'white');
  }

  function updateChessComUsername(value: string) {
    setChessComUsername(value);
    writeStorage(usernameKey, value.trim().replace(/^@/, ''));
  }

  function updateDepth(value: number) {
    setDepth(value);
    writeStorage(depthKey, String(value));
  }

  function updateActualArrowColor(value: string) {
    setActualArrowColor(value);
    writeStorage(actualArrowColorKey, value);
  }

  function updateBestArrowColor(value: string) {
    setBestArrowColor(value);
    writeStorage(bestArrowColorKey, value);
  }

  const liveBest = live.analysis?.lines[0];
  const evalWhiteCp = practice
    ? null
    : exploration
      ? exploreFen && liveBest
        ? scoreToWhiteCp(liveBest.score, exploreFen)
        : null
      : ply === 0
        ? (reviewed[0]?.evalBefore ?? null)
        : (activeReview?.evalAfter ?? null);

  const comparison = useMemo(() => {
    if (!exploration || exploration.cursor !== 1 || !live.analysis?.lines[0]) return null;
    const gameMove = reviewed[exploration.originPly];
    const first = exploration.moves[0];
    if (!gameMove) return null;
    if (first.uci === gameMove.uci) return 'This is the move from the game.';
    const lineWin = winChanceFor(gameMove.color, scoreToWhiteCp(live.analysis.lines[0].score, first.fen));
    const diff = lineWin - gameMove.winAfter;
    const gameText = `${moveLabel(gameMove.before, gameMove.san)} (${scoreLabel(gameMove.evalAfter)})`;
    if (diff >= 3) return `Better than the game move ${gameText}.`;
    if (diff <= -3) return `Worse than the game move ${gameText}.`;
    return `About as good as the game move ${gameText}.`;
  }, [exploration, live.analysis, reviewed]);

  const arrows = useMemo<Arrow[]>(() => {
    const arrow = (uci: string | undefined, color: string): Arrow[] =>
      uci && uci.length >= 4 ? [{ startSquare: uci.slice(0, 2), endSquare: uci.slice(2, 4), color }] : [];

    if (practice) {
      if (!practiceMove) return [];
      if (practice.status === 'revealed' || practice.status === 'correct') {
        return practice.attempt ? [] : arrow(practiceMove.bestMove, bestArrowColor);
      }
      return arrow(practice.replyUci, actualArrowColor);
    }
    if (exploration) return arrow(liveBest?.pv[0], bestArrowColor);
    if (!activeReview) return [];
    const playedBest = activeReview.bestMove === activeReview.uci;
    return [
      ...arrow(activeReview.uci, playedBest ? bestArrowColor : actualArrowColor),
      ...(playedBest ? [] : arrow(activeReview.bestMove, bestArrowColor)),
    ];
  }, [activeReview, actualArrowColor, bestArrowColor, exploration, liveBest, practice, practiceMove]);

  const squareStyles = useMemo<Record<string, CSSProperties>>(() => {
    const styles: Record<string, CSSProperties> = {};
    const add = (square: string | undefined, style: CSSProperties) => {
      if (!square) return;
      styles[square] = { ...styles[square], ...style };
    };
    const highlightMove = (uci: string | undefined) => {
      add(uci?.slice(0, 2), lastMoveStyle);
      add(uci?.slice(2, 4), lastMoveStyle);
    };

    if (practice && practiceMove) {
      const previous = game?.moves[practiceMove.ply - 2];
      highlightMove(practice.attempt?.uci ?? (previous ? moveToUci(previous) : undefined));
      if (practice.hint && practice.status === 'solving') add(practiceMove.bestMove.slice(0, 2), hintStyle);
    } else if (exploration) {
      const lastLine = exploration.moves[exploration.cursor - 1];
      const previous = game?.moves[exploration.originPly - 1];
      highlightMove(lastLine?.uci ?? (previous ? moveToUci(previous) : undefined));
    } else if (ply > 0 && game) {
      highlightMove(moveToUci(game.moves[ply - 1]));
      if (activeReview && activeReview.bestMove !== activeReview.uci) {
        add(activeReview.bestMove.slice(0, 2), bestSquareStyle);
        add(activeReview.bestMove.slice(2, 4), bestSquareStyle);
      }
    }

    if (selectedSquare) {
      add(selectedSquare, selectedStyle);
      new Chess(boardFen)
        .moves({ square: selectedSquare as Square, verbose: true })
        .forEach((move) => add(move.to, move.captured ? captureTargetStyle : targetStyle));
    }

    return styles;
  }, [activeReview, boardFen, exploration, game, ply, practice, practiceMove, selectedSquare]);

  const boardTurn = sideToMove(boardFen);
  const topColor: Color = orientation === 'white' ? 'b' : 'w';
  const bottomColor: Color = orientation === 'white' ? 'w' : 'b';
  const strip = (color: Color, position: 'top' | 'bottom') => (
    <PlayerStrip
      color={color}
      position={position}
      name={color === 'w' ? white : black}
      elo={game?.headers[color === 'w' ? 'WhiteElo' : 'BlackElo']}
      clock={game ? clockAt(game, color, practiceMove ? practiceMove.ply - 1 : ply) : '--:--'}
      isYou={knownColor === color}
      toMove={boardTurn === color}
    />
  );

  const modeLabel = practice ? 'Practice' : exploration ? 'Exploring a line' : null;

  return (
    <main className="app-shell">
      <section className="review-stage" aria-label="Chess review workspace">
        <header className="topbar">
          <div className="title-block">
            <p className="eyebrow">
              Post-game review
              {sourceInfo?.source ? (
                <a href={sourceInfo.source} target="_blank" rel="noreferrer">
                  <ExternalLink size={12} />
                  Source
                </a>
              ) : null}
            </p>
            <h1>{game ? `${white} vs ${black}` : 'Chess Review'}</h1>
          </div>
          <div className="top-actions">
            <button type="button" className="command" onClick={flipBoard} title="Flip board (F)">
              <RotateCcw size={17} />
              <span className="label">Flip</span>
            </button>
            <button
              type="button"
              className={`command ${settingsOpen ? 'active' : ''}`}
              onClick={() => setSettingsOpen((current) => !current)}
              aria-expanded={settingsOpen}
              title="Game input and settings"
            >
              <SlidersHorizontal size={17} />
              <span className="label">Game</span>
            </button>
            {isAnalyzing ? (
              <button type="button" className="command danger" onClick={() => abortRef.current?.abort()}>
                <Pause size={17} />
                Stop
              </button>
            ) : (
              <button type="button" className="command primary" onClick={() => void runReview()}>
                <Play size={17} />
                Analyze
              </button>
            )}
          </div>
          {isAnalyzing || error ? (
            <div className={`topbar-status ${error ? 'error' : ''}`} role="status">
              <span>{error ?? `${status} · ${progress}%`}</span>
              {isAnalyzing ? (
                <div className="progress-track" aria-hidden="true">
                  <span style={{ width: `${progress}%` }} />
                </div>
              ) : null}
            </div>
          ) : null}
        </header>

        <div className={`workspace-grid ${settingsOpen ? 'settings-open' : ''}`}>
          {settingsOpen ? (
            <aside className="input-panel" aria-label="Game input and settings">
              <label className="field-label" htmlFor="pgn-input">
                <ClipboardPaste size={16} />
                PGN or Chess.com link
              </label>
              <textarea
                id="pgn-input"
                value={pgn}
                onChange={(event) => {
                  setPgn(event.target.value);
                  setSourceInfo(null);
                }}
                spellCheck={false}
              />
              <div className="url-import-row">
                <label htmlFor="chesscom-username">Your Chess.com username</label>
                <input
                  id="chesscom-username"
                  type="text"
                  value={chessComUsername}
                  onChange={(event) => updateChessComUsername(event.target.value)}
                  placeholder="shows the board from your side"
                  disabled={isAnalyzing}
                />
              </div>
              <div className="control-row">
                <label htmlFor="depth">Engine depth {depth}</label>
                <input
                  id="depth"
                  type="range"
                  min="8"
                  max="20"
                  value={depth}
                  onChange={(event) => updateDepth(Number(event.target.value))}
                  disabled={isAnalyzing}
                />
              </div>
              <div className="color-settings" aria-label="Arrow colours">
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
                <button
                  type="button"
                  className="reset-colors"
                  onClick={() => {
                    updateActualArrowColor(defaultActualArrowColor);
                    updateBestArrowColor(defaultBestArrowColor);
                  }}
                >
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
                  <Sparkles size={16} />
                  Sample
                </button>
                <button
                  type="button"
                  className="command primary"
                  onClick={() => void runReview()}
                  disabled={isAnalyzing}
                >
                  <Activity size={16} />
                  Review
                </button>
              </div>
              {error ? <p className="error-text">{error}</p> : null}
              <p className="muted small shortcuts">
                Keys: ← → step · Home/End · F flip · Esc back to game
              </p>
            </aside>
          ) : null}

          <section className="board-panel" aria-label="Board">
            {strip(topColor, 'top')}
            <div className="board-row">
              {practice ? <div className="eval-bar placeholder" /> : <EvalBar whiteCp={evalWhiteCp} orientation={orientation} />}
              <div className="board-wrap">
                <Chessboard
                  options={{
                    id: 'review-board',
                    position: boardFen,
                    boardOrientation: orientation,
                    allowDragging: interactive,
                    canDragPiece: ({ piece }) => piece.pieceType[0] === boardTurn,
                    allowDrawingArrows: true,
                    clearArrowsOnPositionChange: true,
                    showAnimations: true,
                    animationDurationInMs: 180,
                    arrows,
                    arrowOptions: {
                      ...arrowOptions,
                      // Colours for arrows you draw yourself with right-click drag.
                      colors: { ...arrowOptions.colors, default: actualArrowColor, shift: bestArrowColor },
                      color: actualArrowColor,
                      secondaryColor: bestArrowColor,
                    },
                    squareStyles,
                    onPieceDrop: ({ sourceSquare, targetSquare }) =>
                      targetSquare ? playFromBoard(sourceSquare, targetSquare) : false,
                    onSquareClick: ({ square }) => clickSquare(square),
                    boardStyle: {
                      borderRadius: '6px',
                      boxShadow: '0 18px 50px rgba(17, 24, 39, 0.22)',
                    },
                    lightSquareStyle: { backgroundColor: '#e7dcc7' },
                    darkSquareStyle: { backgroundColor: '#52715f' },
                    darkSquareNotationStyle: { color: '#f4ead7' },
                    lightSquareNotationStyle: { color: '#314337' },
                  }}
                />
                {pendingPromotion ? (
                  <PromotionPicker
                    color={boardTurn}
                    onPick={(piece) => playFromBoard(pendingPromotion.from, pendingPromotion.to, piece)}
                    onCancel={() => setPromotion(null)}
                  />
                ) : null}
              </div>
            </div>
            {strip(bottomColor, 'bottom')}
            <div className="board-controls" aria-label="Position controls">
              {modeLabel ? (
                <button type="button" className="mode-pill" onClick={exitMode} title="Back to game (Esc)">
                  {modeLabel}
                  <X size={14} />
                </button>
              ) : null}
              <button
                type="button"
                className="icon-button"
                onClick={() => (exploration ? step(-exploration.cursor) : goTo(0))}
                disabled={Boolean(practice) || (!exploration && !totalPlies)}
                aria-label="Go to start"
                title="Start (Home)"
              >
                <ChevronsLeft size={20} />
              </button>
              <button
                type="button"
                className="icon-button"
                onClick={() => step(-1)}
                disabled={Boolean(practice) || (exploration ? exploration.cursor === 0 : ply === 0)}
                aria-label="Previous move"
                title="Previous (←)"
              >
                <ChevronLeft size={20} />
              </button>
              <button
                type="button"
                className="icon-button play-control"
                onClick={() => {
                  if (exploration || practice) exitMode();
                  setIsPlaying((current) => !current);
                }}
                disabled={!totalPlies || (!isPlaying && ply >= totalPlies)}
                aria-label={isPlaying ? 'Pause playback' : 'Play through the game'}
                title={isPlaying ? 'Pause' : 'Play'}
              >
                {isPlaying ? <Pause size={20} /> : <Play size={20} />}
              </button>
              <button
                type="button"
                className="icon-button"
                onClick={() => step(1)}
                disabled={
                  Boolean(practice) ||
                  (exploration ? exploration.cursor >= exploration.moves.length : ply >= totalPlies)
                }
                aria-label="Next move"
                title="Next (→)"
              >
                <ChevronRight size={20} />
              </button>
              <button
                type="button"
                className="icon-button"
                onClick={() =>
                  exploration ? step(exploration.moves.length - exploration.cursor) : goTo(totalPlies)
                }
                disabled={Boolean(practice) || (!exploration && !totalPlies)}
                aria-label="Go to end"
                title="End (End)"
              >
                <ChevronsRight size={20} />
              </button>
            </div>
          </section>

          <aside className="review-panel" aria-label="Review">
            {game ? (
              <SummaryCard
                summary={summary}
                userColor={userColor}
                userKnown={Boolean(knownColor)}
                complete={complete}
                practiceCount={complete && !practice ? practicePlies.length : 0}
                onPractice={startPractice}
              />
            ) : null}

            {practice ? (
              <PracticeCard
                practice={practice}
                move={practiceMove}
                onHint={() => updatePractice({ hint: true, struggled: true, feedback: 'The highlighted piece is the one to move.' })}
                onReveal={() =>
                  practiceMove &&
                  finishPuzzle('revealed', `${practiceMove.bestMoveSan} was the move.`)
                }
                onRetry={() => updatePractice({ attempt: null, status: 'solving', feedback: '', replyUci: undefined })}
                onNext={nextPuzzle}
                onExplore={() =>
                  practiceMove && exploreFrom(practiceMove.ply - 1, practiceMove.bestLine, practiceMove.ply - 1)
                }
                onRestart={startPractice}
                onExit={exitMode}
              />
            ) : exploration ? (
              <ExploreCard
                exploration={exploration}
                analysis={live.analysis}
                searching={live.searching}
                comparison={comparison}
                onCursor={(cursor) => setExploration({ ...exploration, cursor })}
                onPlay={(uci) => playFromBoard(uci.slice(0, 2), uci.slice(2, 4), uci[4])}
                onUndo={() =>
                  setExploration({
                    ...exploration,
                    moves: exploration.moves.slice(0, exploration.cursor - 1),
                    cursor: exploration.cursor - 1,
                  })
                }
                onExit={exitMode}
              />
            ) : (
              <MoveDetail
                move={activeReview}
                pendingSan={ply > 0 && !activeReview && game ? game.moves[ply - 1].san : undefined}
                isStart={ply === 0 && totalPlies > 0}
                canGoNext={ply < totalPlies}
                onNext={() => goTo(ply + 1)}
                onTryBest={(move) => exploreFrom(move.ply - 1, move.bestLine, move.ply)}
              />
            )}

            {game ? (
              <OpeningCard
                key={reviewCacheKey(game.moves.map((move) => move.san), 0)}
                report={openingReport}
                headerName={openingNameFromHeaders(game.headers)}
                userColor={userColor}
                reviewed={reviewed}
                engine={liveEngine}
                depth={depth}
                onExplore={exploreOpeningMove}
              />
            ) : null}

            <EvalGraph reviewed={reviewed} totalMoves={totalPlies} ply={ply} onSelect={goTo} />
            <MoveList moves={game?.moves ?? []} reviewed={reviewed} ply={ply} onSelect={goTo} />
          </aside>
        </div>
      </section>
    </main>
  );
}

function newPracticeState(plies: number[]): PracticeState {
  return {
    plies,
    index: 0,
    attempt: null,
    status: 'solving',
    feedback: '',
    hint: false,
    struggled: false,
    results: {},
  };
}

function moveToUciFromSan(fen: string, san?: string): string | undefined {
  return san ? playLine(fen, [san])[0]?.uci : undefined;
}

/** Plays SAN or UCI moves from a position, stopping at the first illegal one. */
function playLine(fen: string, moves: string[]): LineMove[] {
  const board = new Chess(fen);
  const line: LineMove[] = [];

  for (const move of moves) {
    try {
      const played = /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(move)
        ? board.move({ from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] })
        : board.move(move);
      line.push({ san: played.san, uci: moveToUci(played), fen: board.fen() });
    } catch {
      break;
    }
  }

  return line;
}

/** Clock for `color` in the position after `ply` moves. */
function clockAt(game: ParsedGame, color: Color, ply: number): string {
  for (let index = Math.min(ply, game.moves.length) - 1; index >= 0; index -= 1) {
    if (game.moves[index].color === color && game.moveClocks[index]) {
      return formatClock(game.moveClocks[index]);
    }
  }
  return formatClock(initialClock(game.headers.TimeControl));
}

function initialClock(timeControl?: string) {
  const seconds = Number(String(timeControl ?? '').split('+')[0]);
  if (!Number.isFinite(seconds) || seconds <= 0) return undefined;
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function formatClock(clock?: string) {
  if (!clock) return '--:--';
  const parts = clock.split(':').map(Number);
  const [minutes, seconds] = parts.length === 3 ? [parts[0] * 60 + parts[1], parts[2]] : parts;
  if (parts.length < 2 || !Number.isFinite(minutes) || !Number.isFinite(seconds)) return clock;
  return `${minutes}:${String(Math.floor(seconds)).padStart(2, '0')}`;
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

function reviewWorkers(): number {
  return clampNumber((navigator.hardwareConcurrency || 4) - 2, 1, 4, 2);
}

function clampNumber(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Settings just won't persist.
  }
}

export default App;
