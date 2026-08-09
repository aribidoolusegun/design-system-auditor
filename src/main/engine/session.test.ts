import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_PROJECT_SETTINGS, NO_PARENT, type FileSnapshot } from '../../types/index';
import { createScanSession, PROGRESS_INTERVAL_MS, ScanInProgressError } from './session';
import type { ScanOptions } from './scan';

/**
 * The scan session — M2.4.
 *
 * Every test here injects the traversal and the clock, so none of them touch Figma
 * and none of them wait on real time. That is the whole reason the session takes
 * `run` and `clock` as options: the alternative is a suite that sleeps.
 */

function snapshot(nodeCount: number, over: Partial<FileSnapshot> = {}): FileSnapshot {
  const nodes = Array.from({ length: nodeCount }, (_, i) => ({
    id: `n${String(i)}`,
    name: 'Node',
    type: 'FRAME',
    pageIndex: 0,
    depth: 0,
    visible: true,
    effectivelyHidden: false,
    locked: false,
    opacity: 1,
    effectiveOpacity: 1,
    width: 100,
    height: 100,
    fills: [],
    strokes: [],
    strokeWeights: null,
    corners: null,
    styles: { fill: null, stroke: null, text: null, effect: null, grid: null },
    boundVariables: { byField: {}, cornerRadiusFullyBound: false, strokeWeightFullyBound: false },
    autoLayout: null,
    text: null,
    component: null,
    insideInstance: false,
    childCount: 0,
  }));

  return {
    schemaVersion: 1,
    capturedAt: '2026-08-09T00:00:00.000Z',
    scope: { kind: 'file' },
    fileName: 'Test',
    stats: {
      nodesVisited: nodeCount,
      pagesScanned: 1,
      durationMs: 0,
      truncated: false,
      truncatedReason: null,
      excludedCount: 0,
    },
    eligibleNodes: {
      colour: 0,
      typography: 0,
      layout: 0,
      spacing: 0,
      component: 0,
      variable: 0,
    },
    pages: [{ id: 'p', name: 'Page 1', nodeCount }],
    nodes,
    parentIndex: nodes.map(() => NO_PARENT),
    localStyles: [],
    localVariables: [],
    variableCollections: [],
    ...over,
  };
}

const base = { scope: { kind: 'file' } as const, settings: DEFAULT_PROJECT_SETTINGS };

/** Reads by index, failing readably rather than with a non-null assertion. */
function at<T>(items: readonly T[], index: number): T {
  const found = items[index];
  if (found === undefined) throw new Error(`nothing at index ${String(index)}`);
  return found;
}

describe('running a scan', () => {
  it('returns a snapshot with the pipeline as the authority on eligibility', async () => {
    const session = createScanSession();
    const result = await session.run({ ...base, run: () => Promise.resolve(snapshot(3)) });

    // The walk's own placeholder was 0 for every category. Three plain 100×100
    // frames are eligible for everything, so the pipeline's answer must have
    // replaced it rather than sat beside it.
    expect(result.snapshot.eligibleNodes.colour).toBe(3);
    expect(result.snapshot.stats.excludedCount).toBe(0);
  });

  it('records excluded nodes in stats', async () => {
    const session = createScanSession();
    const zeroArea = snapshot(2);
    const shrunk: FileSnapshot = {
      ...zeroArea,
      nodes: zeroArea.nodes.map((n) => ({ ...n, width: 0, height: 0 })),
    };

    const result = await session.run({ ...base, run: () => Promise.resolve(shrunk) });

    expect(result.snapshot.stats.excludedCount).toBe(2);
    expect(result.exclusions).toEqual([{ reason: 'zero-area', count: 2 }]);
  });

  it('reports exclusion reasons in descending count order', async () => {
    const session = createScanSession();
    const file = snapshot(4);
    const mixed: FileSnapshot = {
      ...file,
      nodes: [
        { ...at(file.nodes, 0), width: 0 },
        { ...at(file.nodes, 1), width: 0 },
        { ...at(file.nodes, 2), width: 0 },
        { ...at(file.nodes, 3), opacity: 0, effectiveOpacity: 0 },
      ],
    };

    const result = await session.run({ ...base, run: () => Promise.resolve(mixed) });

    expect(result.exclusions.map((e) => e.reason)).toEqual(['zero-area', 'transparent']);
  });

  it('measures duration from the injected clock', async () => {
    const session = createScanSession();
    let now = 1000;
    const result = await session.run({
      ...base,
      clock: () => now,
      run: () => {
        now = 1750;
        return Promise.resolve(snapshot(1));
      },
    });

    expect(result.durationMs).toBe(750);
  });

  it('passes the cancellation token down to the traversal', async () => {
    const session = createScanSession();
    let handedToken = false;

    await session.run({
      ...base,
      run: (options) => {
        handedToken = options.token !== undefined;
        return Promise.resolve(snapshot(1));
      },
    });

    // The token is the entire mechanism by which a later message can stop this
    // traversal. If it is not handed over, cancel silently does nothing.
    expect(handedToken).toBe(true);
  });

  it('forwards limits only when supplied', async () => {
    const session = createScanSession();
    const calls: ScanOptions[] = [];
    const run = (options: ScanOptions): Promise<FileSnapshot> => {
      calls.push(options);
      return Promise.resolve(snapshot(1));
    };

    await session.run({ ...base, run });
    await session.run({ ...base, run, limits: { chunkSize: 50 } });

    // `exactOptionalPropertyTypes` distinguishes an absent key from an explicit
    // `undefined`, and `walk` reads `limits` with `??`. An explicit `undefined`
    // would work; a `{ limits: undefined }` spread into a partial would not be
    // caught by a test that only checked the second call.
    expect('limits' in at(calls, 0)).toBe(false);
    expect(at(calls, 1).limits).toEqual({ chunkSize: 50 });
  });
});

describe('one scan at a time', () => {
  it('rejects a second scan while the first is running', async () => {
    const session = createScanSession();
    let release = (): void => {
      /* replaced below */
    };
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const first = session.run({ ...base, run: () => gate.then(() => snapshot(1)) });

    await expect(session.run({ ...base, run: () => Promise.resolve(snapshot(1)) })).rejects.toThrow(
      ScanInProgressError,
    );

    release();
    await first;
  });

  it('reports whether a scan is running', async () => {
    const session = createScanSession();
    expect(session.running).toBe(false);

    let release = (): void => {
      /* replaced below */
    };
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const run = session.run({ ...base, run: () => gate.then(() => snapshot(1)) });

    expect(session.running).toBe(true);
    release();
    await run;
    expect(session.running).toBe(false);
  });

  it('accepts a new scan after a failed one', async () => {
    // The `finally` in `run` exists for this. Without it a single thrown traversal
    // wedges the session and every later scan is rejected as "already running" —
    // a plugin that works until it doesn't, then never again until reload.
    const session = createScanSession();

    await expect(
      session.run({ ...base, run: () => Promise.reject(new Error('boom')) }),
    ).rejects.toThrow('boom');

    expect(session.running).toBe(false);
    await expect(
      session.run({ ...base, run: () => Promise.resolve(snapshot(1)) }),
    ).resolves.toBeDefined();
  });

  it('cancel is a no-op when nothing is running', () => {
    const session = createScanSession();
    expect(() => {
      session.cancel();
    }).not.toThrow();
  });

  it('cancel reaches the token of the running traversal', async () => {
    const session = createScanSession();
    let cancelledDuringRun: boolean | null = null;

    await session.run({
      ...base,
      run: (options) => {
        session.cancel();
        cancelledDuringRun = options.token?.cancelled ?? null;
        return Promise.resolve(snapshot(1));
      },
    });

    expect(cancelledDuringRun).toBe(true);
  });
});

describe('progress', () => {
  /** Drives `onProgress` `count` times with a clock the test controls. */
  async function emit(count: number, gapMs: number) {
    const onProgress = vi.fn();
    let now = 0;

    await createScanSession().run({
      ...base,
      onProgress,
      clock: () => now,
      run: (options) => {
        for (let i = 0; i < count; i += 1) {
          options.onProgress?.({
            phase: 'collecting',
            nodesVisited: (i + 1) * 100,
            pagesScanned: 1,
            totalPages: 4,
          });
          now += gapMs;
        }
        return Promise.resolve(snapshot(1));
      },
    });

    return onProgress;
  }

  it('emits the first update immediately', async () => {
    const onProgress = await emit(1, 0);
    // `lastEmit` starts at -Infinity precisely so the first message is not eaten by
    // the throttle. A panel that shows nothing for the first 100 ms of every scan
    // looks like a panel that did not start.
    expect(onProgress.mock.calls[0]?.[0]).toMatchObject({ phase: 'collecting', nodesVisited: 100 });
  });

  it('throttles updates inside the interval', async () => {
    const onProgress = await emit(10, 0);
    // Ten walk callbacks with the clock frozen: one collecting message, plus the
    // forced analysing one.
    expect(onProgress).toHaveBeenCalledTimes(2);
  });

  it('lets updates through once the interval has passed', async () => {
    const onProgress = await emit(5, PROGRESS_INTERVAL_MS);
    expect(onProgress).toHaveBeenCalledTimes(6);
  });

  it('always emits the analysing phase, however busy the throttle', async () => {
    const onProgress = await emit(50, 0);
    // Forced rather than throttled: the analysing pass makes no further callbacks,
    // so a dropped message here leaves the UI reading "collecting" until the result
    // lands — which on a large file is the longest part of the wait.
    expect(onProgress.mock.calls.at(-1)?.[0]).toMatchObject({ phase: 'analysing' });
  });

  it('reports percent from pages when more than one page is in scope', async () => {
    const onProgress = await emit(1, 0);
    expect(onProgress.mock.calls[0]?.[0]).toMatchObject({ percent: 25 });
  });

  it('reports null percent for a single page', async () => {
    const onProgress = vi.fn();
    await createScanSession().run({
      ...base,
      onProgress,
      run: (options) => {
        options.onProgress?.({
          phase: 'collecting',
          nodesVisited: 10,
          pagesScanned: 0,
          totalPages: 1,
        });
        return Promise.resolve(snapshot(1));
      },
    });

    // A one-page scan has no honest fraction — it would sit at 0 and jump to 100.
    // `null` is what tells the UI to show an indeterminate bar instead of a lie.
    expect(onProgress.mock.calls[0]?.[0]).toMatchObject({ percent: null });
  });

  it('never reports above 100 percent', async () => {
    const onProgress = vi.fn();
    await createScanSession().run({
      ...base,
      onProgress,
      run: (options) => {
        options.onProgress?.({
          phase: 'collecting',
          nodesVisited: 10,
          pagesScanned: 9,
          totalPages: 4,
        });
        return Promise.resolve(snapshot(1));
      },
    });

    expect(onProgress.mock.calls[0]?.[0]).toMatchObject({ percent: 100 });
  });
});
