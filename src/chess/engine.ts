export type EngineScore =
  | { type: 'cp'; value: number }
  | { type: 'mate'; value: number };

export type EngineLine = {
  /** Score from the side to move's point of view. */
  score: EngineScore;
  depth: number;
  pv: string[];
};

export type EngineAnalysis = {
  fen: string;
  bestMove: string;
  depth: number;
  /** Best line first. Usually one entry per requested MultiPV line. */
  lines: EngineLine[];
};

export type AnalyzeOptions = {
  depth: number;
  /** Stop early after this many positions, so one sharp position can't hold up a review. */
  nodes?: number;
  multiPv?: number;
  /** Restrict the search to these UCI moves. */
  searchMoves?: string[];
  signal?: AbortSignal;
  /** Called each time a full set of lines is available at a new depth. */
  onUpdate?: (analysis: EngineAnalysis) => void;
};

/** A UCI engine speaking line-by-line, e.g. a Stockfish Web Worker. */
export type UciProcess = {
  send(command: string): void;
  onLine(listener: (line: string) => void): void;
  onError(listener: (error: Error) => void): void;
  terminate(): void;
};

type Job = {
  fen: string;
  options: AnalyzeOptions;
  resolve: (analysis: EngineAnalysis) => void;
  reject: (error: unknown) => void;
  lines: Map<number, EngineLine>;
  reportedDepth: number;
  cancelled: boolean;
  removeAbortListener: () => void;
};

export const engineVersion = 'stockfish-19-lite';

/**
 * Serialises searches on one UCI engine. A search only starts once the
 * previous one has printed its `bestmove`, so a cancelled search can never
 * leak its result into the next request.
 */
export class Engine {
  private process: UciProcess | null = null;
  private ready: Promise<void> | null = null;
  private queue: Job[] = [];
  private current: Job | null = null;
  private multiPv = 1;
  private readonly createProcess: () => UciProcess;

  constructor(options: { createProcess?: () => UciProcess } = {}) {
    this.createProcess = options.createProcess ?? createStockfishWorker;
  }

  /** Loads the engine ahead of the first search. */
  prepare(): Promise<void> {
    return this.init();
  }

  analyze(fen: string, options: AnalyzeOptions): Promise<EngineAnalysis> {
    const { signal } = options;
    if (signal?.aborted) return Promise.reject(abortError());

    return new Promise((resolve, reject) => {
      const job: Job = {
        fen,
        options,
        resolve,
        reject,
        lines: new Map(),
        reportedDepth: 0,
        cancelled: false,
        removeAbortListener: () => undefined,
      };

      if (signal) {
        const onAbort = () => this.cancel(job);
        signal.addEventListener('abort', onAbort, { once: true });
        job.removeAbortListener = () => signal.removeEventListener('abort', onAbort);
      }

      this.queue.push(job);
      void this.pump();
    });
  }

  dispose(): void {
    for (const job of [...this.queue, ...(this.current ? [this.current] : [])]) {
      this.settle(job, () => job.reject(abortError()));
    }
    this.queue = [];
    this.current = null;
    this.process?.terminate();
    this.process = null;
    this.ready = null;
  }

  private cancel(job: Job): void {
    if (job === this.current) {
      // Keep it as `current` until its bestmove arrives; the next search waits.
      job.cancelled = true;
      this.process?.send('stop');
      this.settle(job, () => job.reject(abortError()));
      return;
    }

    const index = this.queue.indexOf(job);
    if (index >= 0) this.queue.splice(index, 1);
    this.settle(job, () => job.reject(abortError()));
  }

  private settle(job: Job, finish: () => void): void {
    job.removeAbortListener();
    finish();
  }

  private async pump(): Promise<void> {
    if (this.current || this.queue.length === 0) return;

    try {
      await this.init();
    } catch (error) {
      const failed = this.queue.splice(0);
      failed.forEach((job) => this.settle(job, () => job.reject(error)));
      this.ready = null;
      return;
    }

    if (this.current) return;
    const job = this.queue.shift();
    if (!job) return;

    this.current = job;
    const process = this.process!;
    const multiPv = Math.max(1, job.options.multiPv ?? 1);

    if (multiPv !== this.multiPv) {
      process.send(`setoption name MultiPV value ${multiPv}`);
      this.multiPv = multiPv;
    }

    process.send(`position fen ${job.fen}`);
    const searchMoves = job.options.searchMoves?.length
      ? ` searchmoves ${job.options.searchMoves.join(' ')}`
      : '';
    const nodes = job.options.nodes ? ` nodes ${job.options.nodes}` : '';
    process.send(`go depth ${job.options.depth}${nodes}${searchMoves}`);
  }

  private init(): Promise<void> {
    if (this.ready) return this.ready;

    this.ready = new Promise<void>((resolve, reject) => {
      const process = this.createProcess();
      this.process = process;
      // A new engine starts from its own default.
      this.multiPv = 1;
      let stage: 'uci' | 'ready' | 'running' = 'uci';

      process.onError((error) => {
        if (stage !== 'running') reject(error);
        else this.failAll(error);
      });

      process.onLine((line) => {
        if (stage === 'running') {
          this.handleLine(line);
        } else if (stage === 'uci' && line === 'uciok') {
          stage = 'ready';
          // Single-threaded on purpose: in WebAssembly, extra search threads
          // made fixed-depth searches slower. EnginePool uses the other cores.
          process.send('setoption name Hash value 16');
          process.send('isready');
        } else if (stage === 'ready' && line === 'readyok') {
          stage = 'running';
          resolve();
        }
      });

      process.send('uci');
    });

    return this.ready;
  }

  private failAll(error: Error): void {
    const jobs = [...(this.current ? [this.current] : []), ...this.queue.splice(0)];
    this.current = null;
    jobs.forEach((job) => {
      if (!job.cancelled) this.settle(job, () => job.reject(error));
    });
    this.process?.terminate();
    this.process = null;
    this.ready = null;
  }

  private handleLine(line: string): void {
    const job = this.current;
    if (!job) return;

    if (line.startsWith('info ') && !job.cancelled) {
      const info = parseInfoLine(line);
      if (!info) return;
      job.lines.set(info.multipv, info.line);
      this.reportProgress(job, info.multipv);
      return;
    }

    if (!line.startsWith('bestmove')) return;

    this.current = null;
    if (!job.cancelled) {
      const bestMove = line.split(/\s+/)[1] ?? '';
      const analysis = snapshot(job, bestMove);
      this.settle(job, () => job.resolve(analysis));
    }
    void this.pump();
  }

  private reportProgress(job: Job, multipv: number): void {
    const { onUpdate, multiPv = 1 } = job.options;
    const wanted = Math.min(multiPv, job.options.searchMoves?.length || multiPv);
    if (!onUpdate || multipv !== wanted) return;
    const analysis = snapshot(job, job.lines.get(1)?.pv[0] ?? '');
    if (analysis.depth <= job.reportedDepth) return;
    job.reportedDepth = analysis.depth;
    onUpdate(analysis);
  }
}

/**
 * Runs searches on several single-threaded engines at once. Searches start in
 * the order they were requested, each on whichever engine frees up first.
 */
export class EnginePool {
  private readonly idle: Engine[];
  private readonly all: Engine[];
  private disposed = false;
  private readonly waiting: Array<{ start: (engine: Engine) => void; cancel: () => void }> = [];

  constructor(size: number, options: { createProcess?: () => UciProcess } = {}) {
    this.all = Array.from({ length: Math.max(1, size) }, () => new Engine(options));
    this.idle = [...this.all];
  }

  prepare(): Promise<void> {
    return Promise.all(this.all.map((engine) => engine.prepare())).then(() => undefined);
  }

  async analyze(fen: string, options: AnalyzeOptions): Promise<EngineAnalysis> {
    const engine = await this.acquire(options.signal);
    // Without this a search caught mid-handover would start the engine up again.
    if (this.disposed) throw abortError();
    try {
      return await engine.analyze(fen, options);
    } finally {
      this.release(engine);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.waiting.splice(0).forEach((waiter) => waiter.cancel());
    this.all.forEach((engine) => engine.dispose());
  }

  private acquire(signal?: AbortSignal): Promise<Engine> {
    if (signal?.aborted) return Promise.reject(abortError());
    const engine = this.idle.pop();
    if (engine) return Promise.resolve(engine);

    return new Promise((resolve, reject) => {
      const waiter = {
        start: (next: Engine) => {
          signal?.removeEventListener('abort', onAbort);
          resolve(next);
        },
        cancel: () => {
          signal?.removeEventListener('abort', onAbort);
          reject(abortError());
        },
      };
      const onAbort = () => {
        const index = this.waiting.indexOf(waiter);
        if (index >= 0) this.waiting.splice(index, 1);
        reject(abortError());
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      this.waiting.push(waiter);
    });
  }

  private release(engine: Engine): void {
    const next = this.waiting.shift();
    if (next) next.start(engine);
    else this.idle.push(engine);
  }
}

function snapshot(job: Job, bestMove: string): EngineAnalysis {
  const lines = [...job.lines.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, line]) => line);

  return {
    fen: job.fen,
    bestMove: bestMove === '(none)' ? '' : bestMove,
    depth: lines[0]?.depth ?? 0,
    lines,
  };
}

export function parseInfoLine(line: string): { multipv: number; line: EngineLine } | null {
  const parts = line.split(/\s+/);
  const scoreIndex = parts.indexOf('score');
  if (scoreIndex < 0) return null;
  // Bound scores come from aspiration windows and are not real evaluations.
  if (parts[scoreIndex + 3] === 'lowerbound' || parts[scoreIndex + 3] === 'upperbound') return null;

  const type = parts[scoreIndex + 1];
  const value = Number(parts[scoreIndex + 2]);
  if ((type !== 'cp' && type !== 'mate') || !Number.isFinite(value)) return null;

  const pvIndex = parts.indexOf('pv');
  return {
    multipv: numberAfter(parts, 'multipv') ?? 1,
    line: {
      score: { type, value },
      depth: numberAfter(parts, 'depth') ?? 0,
      pv: pvIndex >= 0 ? parts.slice(pvIndex + 1) : [],
    },
  };
}

function numberAfter(parts: string[], key: string): number | null {
  const index = parts.indexOf(key);
  const value = index >= 0 ? Number(parts[index + 1]) : Number.NaN;
  return Number.isFinite(value) ? value : null;
}

function abortError(): DOMException {
  return new DOMException('Analysis cancelled.', 'AbortError');
}

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

function createStockfishWorker(): UciProcess {
  const worker = new Worker('/engine/stockfish-19-lite-single.js');

  return {
    send: (command) => worker.postMessage(command),
    onLine: (listener) => worker.addEventListener('message', (event) => listener(String(event.data))),
    onError: (listener) =>
      worker.addEventListener('error', (event) => {
        event.preventDefault();
        listener(new Error(event.message || 'Stockfish failed to load.'));
      }),
    terminate: () => worker.terminate(),
  };
}
