import type { EngineAnalysis, EngineScore } from './chessReview';

type StockfishInstance = {
  addMessageListener(listener: (line: string) => void): void;
  removeMessageListener(listener: (line: string) => void): void;
  postMessage(command: string): void;
  terminate(): void;
};

declare global {
  interface Window {
    Stockfish?: () => Promise<StockfishInstance>;
  }
}

type ParsedInfo = {
  depth: number;
  score: EngineScore | null;
  pv: string[];
};

export class StockfishEngine {
  private engine: StockfishInstance | null = null;
  private readyPromise: Promise<void> | null = null;
  private mode: 'threaded' | 'single' = 'single';

  async init(): Promise<void> {
    if (this.readyPromise) return this.readyPromise;

    this.readyPromise = this.createEngine();
    return this.readyPromise;
  }

  async analyze(fen: string, depth: number, signal?: AbortSignal): Promise<EngineAnalysis> {
    await this.init();

    if (!this.engine) {
      throw new Error('Stockfish did not initialise.');
    }

    if (signal?.aborted) {
      throw new DOMException('Analysis cancelled.', 'AbortError');
    }

    const engine = this.engine;

    return new Promise((resolve, reject) => {
      let latest: ParsedInfo = { depth: 0, score: null, pv: [] };

      const cleanup = () => {
        signal?.removeEventListener('abort', onAbort);
        engine.removeMessageListener(onMessage);
      };

      const onAbort = () => {
        engine.postMessage('stop');
        cleanup();
        reject(new DOMException('Analysis cancelled.', 'AbortError'));
      };

      const onMessage = (line: string) => {
        if (line.startsWith('info depth')) {
          const parsed = parseInfoLine(line);
          if (parsed.depth >= latest.depth && parsed.score) {
            latest = parsed;
          }
          return;
        }

        if (!line.startsWith('bestmove')) return;
        const [, bestMove, , ponder] = line.split(/\s+/);
        cleanup();
        resolve({
          fen,
          bestMove: bestMove ?? '',
          ponder,
          score: latest.score,
          depth: latest.depth,
          pv: latest.pv,
        });
      };

      signal?.addEventListener('abort', onAbort, { once: true });
      engine.addMessageListener(onMessage);
      engine.postMessage(`position fen ${fen}`);
      engine.postMessage(`go depth ${depth}`);
    });
  }

  dispose(): void {
    this.engine?.terminate();
    this.engine = null;
    this.readyPromise = null;
  }

  private async createEngine(): Promise<void> {
    if (canUseThreadedWasm()) {
      this.mode = 'threaded';
      await loadStockfishScript();

      if (!window.Stockfish) {
        throw new Error('Stockfish script loaded but did not expose an engine.');
      }

      this.engine = await window.Stockfish();
    } else {
      this.mode = 'single';
      this.engine = createSingleThreadWorker();
    }

    await this.waitFor('uci', 'uciok');
    if (this.mode === 'threaded') {
      this.engine.postMessage('setoption name Threads value 2');
    }
    this.engine.postMessage('setoption name Hash value 64');
    await this.waitFor('isready', 'readyok');
  }

  private async waitFor(command: string, expected: string): Promise<void> {
    if (!this.engine) return;

    await new Promise<void>((resolve) => {
      const listener = (line: string) => {
        if (line === expected) {
          this.engine?.removeMessageListener(listener);
          resolve();
        }
      };

      this.engine?.addMessageListener(listener);
      this.engine?.postMessage(command);
    });
  }
}

function parseInfoLine(line: string): ParsedInfo {
  const parts = line.split(/\s+/);
  const depth = numberAfter(parts, 'depth') ?? 0;
  const scoreType = valueAfter(parts, 'score');
  const scoreValue = scoreType ? numberAfter(parts, scoreType) : null;
  const pvIndex = parts.indexOf('pv');

  return {
    depth,
    score:
      scoreType && scoreValue !== null
        ? { type: scoreType === 'mate' ? 'mate' : 'cp', value: scoreValue }
        : null,
    pv: pvIndex >= 0 ? parts.slice(pvIndex + 1) : [],
  };
}

function valueAfter(parts: string[], key: string): string | null {
  const index = parts.indexOf(key);
  return index >= 0 ? (parts[index + 1] ?? null) : null;
}

function numberAfter(parts: string[], key: string): number | null {
  const value = valueAfter(parts, key);
  const parsed = value ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

async function loadStockfishScript(): Promise<void> {
  if (window.Stockfish) return;

  await new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-stockfish]');
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Failed to load Stockfish.')), {
        once: true,
      });
      return;
    }

    const script = document.createElement('script');
    script.src = '/stockfish/stockfish.js';
    script.async = true;
    script.dataset.stockfish = 'true';
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Failed to load Stockfish.'));
    document.head.append(script);
  });
}

function createSingleThreadWorker(): StockfishInstance {
  const script = wasmSupported()
    ? '/stockfish-js/stockfish.wasm.js'
    : '/stockfish-js/stockfish.js';
  const worker = new Worker(script);
  const listeners = new Map<(line: string) => void, (event: MessageEvent) => void>();

  return {
    addMessageListener(listener) {
      const wrapped = (event: MessageEvent) => listener(String(event.data));
      listeners.set(listener, wrapped);
      worker.addEventListener('message', wrapped);
    },
    removeMessageListener(listener) {
      const wrapped = listeners.get(listener);
      if (!wrapped) return;
      worker.removeEventListener('message', wrapped);
      listeners.delete(listener);
    },
    postMessage(command) {
      worker.postMessage(command);
    },
    terminate() {
      worker.terminate();
      listeners.clear();
    },
  };
}

function canUseThreadedWasm(): boolean {
  return Boolean(
    window.crossOriginIsolated &&
      typeof SharedArrayBuffer !== 'undefined' &&
      wasmSupported() &&
      typeof Atomics === 'object',
  );
}

function wasmSupported(): boolean {
  const source = Uint8Array.of(0x0, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00);
  return (
    typeof WebAssembly === 'object' &&
    typeof WebAssembly.validate === 'function' &&
    WebAssembly.validate(source)
  );
}
