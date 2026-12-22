import { useEffect, useState } from 'react';
import { isAbortError, type Engine, type EngineAnalysis } from './engine';

/**
 * Live analysis of one position. Restarts when the position or options
 * change, and cancels the previous search so stale results never show.
 */
export function useEngineAnalysis(
  /** Returns the engine to use, so it isn't loaded until there's something to analyse. */
  getEngine: (() => Engine) | null,
  fen: string | null,
  options: { depth: number; multiPv?: number; searchMoves?: string[] },
): { analysis: EngineAnalysis | null; searching: boolean; error: string | null } {
  const { depth, multiPv = 1 } = options;
  const searchMoves = options.searchMoves?.join(' ') ?? '';
  const [state, setState] = useState<{
    key: string;
    analysis: EngineAnalysis | null;
    done: boolean;
    error: string | null;
  }>({ key: '', analysis: null, done: false, error: null });
  const key = fen ? `${fen}|${depth}|${multiPv}|${searchMoves}` : '';

  useEffect(() => {
    if (!fen || !getEngine) return;
    const controller = new AbortController();
    const update = (analysis: EngineAnalysis, done: boolean) =>
      setState({ key, analysis, done, error: null });

    getEngine()
      .analyze(fen, {
        depth,
        multiPv,
        searchMoves: searchMoves ? searchMoves.split(' ') : undefined,
        signal: controller.signal,
        onUpdate: (analysis) => update(analysis, false),
      })
      .then((analysis) => update(analysis, true))
      .catch((error: unknown) => {
        if (isAbortError(error)) return;
        setState({
          key,
          analysis: null,
          done: true,
          error: error instanceof Error ? error.message : 'Engine failed.',
        });
      });

    return () => controller.abort();
  }, [depth, getEngine, fen, key, multiPv, searchMoves]);

  // Results for a different position are never returned.
  const current = state.key === key ? state : null;
  return {
    analysis: current?.analysis ?? null,
    searching: Boolean(fen) && !current?.done,
    error: current?.error ?? null,
  };
}
