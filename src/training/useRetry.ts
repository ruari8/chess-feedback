import { useEffect, useRef, useState } from 'react';
import type { BoardArrow } from '../components/Board';
import type { Chance, ReviewMove } from '../chess/review';
import { isAbortError } from '../chess/engine';
import { explainMove } from '../chess/coach';
import { sacrificeOf } from '../chess/sacrifice';
import { fenAfter, judgeHunt, judgeRetry, sacrificeText, type Verdict } from './judge';

export type RetryStatus = 'solving' | 'checking' | 'wrong' | 'solved' | 'shown';

type State = {
  key: string;
  status: RetryStatus;
  tried: string | null;
  verdict: Verdict | null;
  hints: number;
  /** A hint or a wrong try was used, so it doesn't count as knowing it. */
  struggled: boolean;
};

const fresh = (key: string): State => ({ key, status: 'solving', tried: null, verdict: null, hints: 0, struggled: false });

/**
 * Replays one bad move from a game: find something better, with the engine as judge.
 * With a `chance`, only that sacrifice will do.
 */
export function useRetry(move: ReviewMove | null, chance: Chance | null = null) {
  const key = move ? `${move.before}|${move.uci}|${chance?.uci ?? ''}` : '';
  const [stored, setState] = useState<State>(() => fresh(key));
  // Leaving a retry clears it, so coming back starts over.
  if (stored.key !== key) setState(fresh(key));
  const state = stored.key === key ? stored : fresh(key);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), [key]);

  function play(uci: string) {
    if (!move || state.status !== 'solving') return;
    const checking: State = { ...state, status: 'checking', tried: uci };
    setState(checking);
    controller.current?.abort();
    controller.current = new AbortController();
    const { signal } = controller.current;
    (chance ? judgeHunt(move, chance, uci, signal) : judgeRetry(move, uci, signal))
      .then((verdict) => {
        if (signal.aborted) return;
        const solved = verdict.result === 'best' || verdict.result === 'good';
        setState({ ...checking, verdict, status: solved ? 'solved' : 'wrong', struggled: checking.struggled || !solved });
      })
      .catch((error: unknown) => {
        if (signal.aborted || isAbortError(error)) return;
        setState({ ...checking, status: 'wrong', verdict: { result: 'wrong', headline: "Couldn't check that move", text: 'The engine stopped. Try the move again.' } });
      });
  }

  const answer = chance?.uci ?? move?.bestUci ?? '';
  const arrows: BoardArrow[] = [];
  if (move && state.status === 'shown') arrows.push({ uci: answer, tone: 'best' });
  if (state.status === 'wrong' && state.verdict?.replyUci) arrows.push({ uci: state.verdict.replyUci, tone: 'threat' });

  const idea = move && !chance ? explainMove({ ...move, uci: move.bestUci, san: move.bestSan, classification: 'best' }, move.color) : null;
  const offered = move && chance ? sacrificeOf(move.before, chance.uci, chance.pv.slice(1)) : null;

  return {
    ...state,
    chance,
    /** What the first hint says, before the second points at the piece. */
    hintHeadline: idea?.headline ?? '',
    offered: offered?.piece ?? null,
    /** The line to show at the end. In a hunt that's the sacrifice you found, which may not be the one the review did. */
    answerPv: (chance && (state.verdict?.pv ?? chance.pv)) ?? move?.bestPv ?? [],
    /** Why the answer works. */
    reason: move && chance ? sacrificeText(move, chance.pv) : (idea?.body[0] ?? ''),
    fen: move ? (state.tried ? fenAfter(move.before, state.tried) : move.before) : null,
    arrows,
    /** First hint describes the idea, the second shows the piece. */
    hintSquare: move && state.hints >= 2 && state.status === 'solving' ? answer.slice(0, 2) : null,
    play,
    hint: () => setState({ ...state, hints: state.hints + 1, struggled: true }),
    again: () => setState({ ...state, status: 'solving', tried: null, verdict: null }),
    show: () => {
      controller.current?.abort();
      setState({ ...state, status: 'shown', tried: null, verdict: null, struggled: true });
    },
  };
}

export type Retry = ReturnType<typeof useRetry>;

/** Shortcuts for a retry, the same wherever it appears. */
export function retryKeys(retry: Retry, onNext: () => void): Record<string, () => void> {
  const finished = retry.status === 'solved' || retry.status === 'shown';
  return {
    Enter: () => (finished ? onNext() : retry.status === 'wrong' && retry.again()),
    ' ': () => finished && onNext(),
    h: () => retry.status === 'solving' && retry.hints < 2 && retry.hint(),
  };
}
