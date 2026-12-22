import { useEffect, useMemo, useRef, useState } from 'react';
import type { BoardArrow } from '../components/Board';
import { isAbortError } from '../chess/engine';
import { sideToMove } from '../chess/review';
import { readLine } from '../chess/tactics';
import { explainPuzzleMiss, fenAfter } from './judge';
import type { Puzzle } from './puzzles';

export type PuzzleStatus = 'intro' | 'solving' | 'reply' | 'wrong' | 'solved' | 'shown';

type State = {
  id: string;
  /** Moves of the solution played so far, counting the opponent's first. */
  step: number;
  status: PuzzleStatus;
  tried: string | null;
  why: { text: string; replyUci?: string } | null;
  hints: number;
};

const fresh = (id: string): State => ({ id, step: 0, status: 'intro', tried: null, why: null, hints: 0 });

/** How a puzzle ended. `correct` and `ms` are about the first attempt, `solved` about the end. */
export type PuzzleEnd = { solved: boolean; correct: boolean; ms: number };

export type PuzzleEvents = {
  /** Fires once: on the first miss, hint or solve, whichever comes first. */
  onResult?: (correct: boolean, ms: number) => void;
  /** Fires once, when the puzzle is solved or its answer shown. */
  onFinish?: (end: PuzzleEnd) => void;
};

/** Runs one puzzle. */
export function usePuzzle(puzzle: Puzzle, options: PuzzleEvents & { strict?: boolean }) {
  const [id, startFen, moveText] = puzzle;
  const solution = useMemo(() => readLine(startFen, moveText.split(' ')), [startFen, moveText]);
  const [stored, setState] = useState<State>(() => fresh(id));
  const state = stored.id === id ? stored : fresh(id);
  const started = useRef(0);
  const first = useRef<{ id: string; correct: boolean; ms: number } | null>(null);
  const finished = useRef('');
  const controller = useRef<AbortController | null>(null);
  const position = state.step === 0 ? startFen : solution[state.step - 1].fen;

  // The opponent's moves, after a beat so they can be seen.
  useEffect(() => {
    if (state.status !== 'intro' && state.status !== 'reply') return;
    const timer = setTimeout(
      () => {
        if (state.status === 'intro') started.current = performance.now();
        setState({ ...state, step: state.step + 1, status: 'solving' });
      },
      state.status === 'intro' ? 450 : 320,
    );
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- nothing else changes during the wait, and an unrelated render shouldn't restart it
  }, [state.id, state.step, state.status]);

  useEffect(() => () => controller.current?.abort(), [id]);

  function report(correct: boolean) {
    if (first.current?.id === id) return first.current;
    first.current = { id, correct, ms: performance.now() - started.current };
    options.onResult?.(correct, first.current.ms);
    return first.current;
  }

  function finish(solved: boolean) {
    const { correct, ms } = report(solved);
    if (finished.current === id) return;
    finished.current = id;
    options.onFinish?.({ solved, correct, ms });
  }

  function play(uci: string) {
    if (state.status !== 'solving') return;
    const expected = solution[state.step];
    // Any checkmate solves it, even one the puzzle didn't list.
    const [move] = readLine(position, [uci]);
    if (uci === expected.uci || move?.san.endsWith('#')) {
      const step = uci === expected.uci ? state.step + 1 : state.step;
      const done = uci !== expected.uci || step >= solution.length;
      setState({ ...state, step, status: done ? 'solved' : 'reply', tried: uci === expected.uci ? null : uci, why: null });
      if (done) finish(true);
      return;
    }

    if (options.strict) {
      finish(false);
      return setState({ ...state, status: 'shown', tried: null });
    }
    report(false);
    const wrong: State = { ...state, status: 'wrong', tried: uci, why: null };
    setState(wrong);
    controller.current?.abort();
    controller.current = new AbortController();
    explainPuzzleMiss(position, uci, controller.current.signal)
      .then((why) => setState((current) => (current.id === id && current.tried === uci && current.status === 'wrong' ? { ...current, why } : current)))
      .catch((error: unknown) => {
        if (!isAbortError(error)) console.error('Could not explain that move.', error);
      });
  }

  const arrows: BoardArrow[] = [];
  if (state.status === 'shown' && solution[state.step]) arrows.push({ uci: solution[state.step].uci, tone: 'best' });
  if (state.status === 'wrong' && state.why?.replyUci) arrows.push({ uci: state.why.replyUci, tone: 'threat' });

  return {
    status: state.status,
    why: state.why,
    hints: state.hints,
    fen: state.tried ? fenAfter(position, state.tried) : position,
    /** Position the solver has to find a move in. */
    position,
    lastMove: state.tried ?? solution[state.step - 1]?.uci,
    /** The side you play. */
    side: sideToMove(solution[0].fen),
    solution,
    step: state.step,
    arrows,
    hintSquare: state.hints >= 2 && state.status === 'solving' ? solution[state.step].uci.slice(0, 2) : null,
    play,
    hint: () => {
      report(false);
      setState({ ...state, hints: state.hints + 1 });
    },
    again: () => setState({ ...state, status: 'solving', tried: null, why: null }),
    show: () => {
      finish(false);
      controller.current?.abort();
      setState({ ...state, status: 'shown', tried: null, why: null });
    },
  };
}
