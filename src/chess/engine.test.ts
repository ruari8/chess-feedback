import { describe, expect, it } from 'vitest';
import { Engine, EnginePool, isAbortError, parseInfoLine, type UciProcess } from './engine';

/** A scripted UCI process: searches finish only when the test says so. */
function fakeProcess() {
  const sent: string[] = [];
  let listener: (line: string) => void = () => undefined;
  let position = '';

  const process: UciProcess = {
    send(command) {
      sent.push(command);
      if (command === 'uci') queueMicrotask(() => listener('uciok'));
      if (command === 'isready') queueMicrotask(() => listener('readyok'));
      if (command.startsWith('position fen ')) position = command.slice('position fen '.length);
    },
    onLine: (next) => {
      listener = next;
    },
    onError: () => undefined,
    terminate: () => undefined,
  };

  return {
    process,
    sent,
    get position() {
      return position;
    },
    emit: (line: string) => listener(line),
    searches: () => sent.filter((command) => command.startsWith('go ')).length,
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const fenA = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const fenB = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';

describe('Engine', () => {
  it('runs one search at a time', async () => {
    const fake = fakeProcess();
    const engine = new Engine({ createProcess: () => fake.process });

    const first = engine.analyze(fenA, { depth: 10 });
    const second = engine.analyze(fenB, { depth: 10 });
    await flush();
    expect(fake.searches()).toBe(1);

    fake.emit('info depth 10 multipv 1 score cp 30 pv e2e4 e7e5');
    fake.emit('bestmove e2e4');
    await expect(first).resolves.toMatchObject({ fen: fenA, bestMove: 'e2e4' });
    await flush();
    expect(fake.searches()).toBe(2);
    expect(fake.position).toBe(fenB);

    fake.emit('info depth 10 multipv 1 score cp -25 pv e7e5');
    fake.emit('bestmove e7e5');
    await expect(second).resolves.toMatchObject({ fen: fenB, bestMove: 'e7e5' });
  });

  it("never hands a cancelled search's result to the next request", async () => {
    const fake = fakeProcess();
    const engine = new Engine({ createProcess: () => fake.process });
    const controller = new AbortController();

    const stale = engine.analyze(fenA, { depth: 10, signal: controller.signal });
    await flush();
    const fresh = engine.analyze(fenB, { depth: 10 });
    controller.abort();

    await expect(stale).rejects.toSatisfy(isAbortError);
    expect(fake.sent).toContain('stop');
    // The fresh search must wait for the stopped one to report.
    expect(fake.searches()).toBe(1);

    fake.emit('info depth 7 multipv 1 score cp 30 pv e2e4');
    fake.emit('bestmove e2e4');
    await flush();
    expect(fake.searches()).toBe(2);

    fake.emit('info depth 10 multipv 1 score cp -20 pv c7c5');
    fake.emit('bestmove c7c5');
    await expect(fresh).resolves.toMatchObject({ fen: fenB, bestMove: 'c7c5' });
  });

  it('drops queued searches when they are cancelled before starting', async () => {
    const fake = fakeProcess();
    const engine = new Engine({ createProcess: () => fake.process });
    const controller = new AbortController();

    const running = engine.analyze(fenA, { depth: 10 });
    const queued = engine.analyze(fenB, { depth: 10, signal: controller.signal });
    controller.abort();
    await expect(queued).rejects.toSatisfy(isAbortError);

    fake.emit('info depth 10 multipv 1 score cp 30 pv e2e4');
    fake.emit('bestmove e2e4');
    await running;
    await flush();
    expect(fake.searches()).toBe(1);
  });

  it('collects MultiPV lines in order and reports progress per depth', async () => {
    const fake = fakeProcess();
    const engine = new Engine({ createProcess: () => fake.process });
    const depths: number[] = [];

    const result = engine.analyze(fenA, {
      depth: 12,
      multiPv: 2,
      onUpdate: (analysis) => depths.push(analysis.depth),
    });
    await flush();
    expect(fake.sent).toContain('setoption name MultiPV value 2');

    fake.emit('info depth 11 multipv 1 score cp 30 pv e2e4');
    fake.emit('info depth 11 multipv 2 score cp 20 pv d2d4');
    fake.emit('info depth 12 multipv 1 score cp 32 lowerbound pv e2e4');
    fake.emit('info depth 12 multipv 1 score cp 31 pv e2e4 e7e5');
    fake.emit('info depth 12 multipv 2 score cp 18 pv d2d4 d7d5');
    fake.emit('bestmove e2e4');

    const analysis = await result;
    expect(analysis.lines.map((line) => line.pv[0])).toEqual(['e2e4', 'd2d4']);
    expect(analysis.lines[0].score).toEqual({ type: 'cp', value: 31 });
    expect(depths).toEqual([11, 12]);
  });

  it('passes searchmoves through', async () => {
    const fake = fakeProcess();
    const engine = new Engine({ createProcess: () => fake.process });
    void engine.analyze(fenA, { depth: 8, searchMoves: ['e2e4', 'd2d4'] });
    await flush();
    expect(fake.sent).toContain('go depth 8 searchmoves e2e4 d2d4');
  });
});

describe('parseInfoLine', () => {
  it('reads mate scores and ignores bound scores', () => {
    expect(parseInfoLine('info depth 5 multipv 1 score mate -2 pv e8e7')?.line.score).toEqual({
      type: 'mate',
      value: -2,
    });
    expect(parseInfoLine('info depth 5 score cp 10 upperbound pv e2e4')).toBeNull();
    expect(parseInfoLine('info depth 5 currmove e2e4 currmovenumber 1')).toBeNull();
  });
});

describe('EnginePool', () => {
  it('searches on every engine at once and queues the rest in order', async () => {
    const fakes = [fakeProcess(), fakeProcess()];
    let created = 0;
    const pool = new EnginePool(2, { createProcess: () => fakes[created++].process });
    const fenC = '8/8/8/8/8/8/8/K6k w - - 0 1';

    const first = pool.analyze(fenA, { depth: 10 });
    const second = pool.analyze(fenB, { depth: 10 });
    const third = pool.analyze(fenC, { depth: 10 });
    await flush();
    expect(fakes.map((fake) => fake.searches())).toEqual([1, 1]);
    const firstFake = fakes.find((fake) => fake.position === fenA)!;

    firstFake.emit('info depth 10 multipv 1 score cp 30 pv e2e4');
    firstFake.emit('bestmove e2e4');
    await expect(first).resolves.toMatchObject({ fen: fenA });
    await flush();
    expect(firstFake.position).toBe(fenC);

    firstFake.emit('bestmove a1a2');
    await expect(third).resolves.toMatchObject({ fen: fenC });
    const secondFake = fakes.find((fake) => fake !== firstFake)!;
    secondFake.emit('bestmove e7e5');
    await expect(second).resolves.toMatchObject({ fen: fenB });
  });

  it('drops queued searches when they are aborted', async () => {
    const fake = fakeProcess();
    const pool = new EnginePool(1, { createProcess: () => fake.process });
    const controller = new AbortController();

    const first = pool.analyze(fenA, { depth: 10 });
    const second = pool.analyze(fenB, { depth: 10, signal: controller.signal });
    controller.abort();
    await expect(second).rejects.toSatisfy(isAbortError);

    fake.emit('bestmove e2e4');
    await expect(first).resolves.toMatchObject({ fen: fenA });
    await flush();
    expect(fake.searches()).toBe(1);
  });

  it('settles everything when it is disposed', async () => {
    const pool = new EnginePool(1, { createProcess: () => fakeProcess().process });
    const searches = [pool.analyze(fenA, { depth: 10 }), pool.analyze(fenB, { depth: 10 })];
    pool.dispose();
    const results = await Promise.allSettled(searches);
    expect(results.map((result) => result.status)).toEqual(['rejected', 'rejected']);
  });
});
