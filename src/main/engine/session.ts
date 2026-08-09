/**
 * One scan at a time — M2.4.
 *
 * The engine has had everything this needs since M2.1: `walk` accepts an
 * `onProgress` callback and a `CancellationToken`, and `runExclusionPipeline` is a
 * pure pass over the result. What was missing was an owner — something that holds
 * the token so a *later* message can cancel a traversal that is already running,
 * and that decides how often progress is worth reporting.
 *
 * **Why this is a module and not four lines in `main/index.ts`.** The state is the
 * hard part. `index.ts` is a message switch; giving it a mutable in-flight token,
 * a throttle clock and a rejection rule turns it into a state machine that can only
 * be tested through `postMessage`. Here the clock and the runner are injected and
 * the whole thing runs in a plain Node test.
 *
 * **Nothing below reaches into the collector or the analysis layer.** It calls
 * `scan()` and `runExclusionPipeline()` as they are. Both are frozen.
 */

import { runExclusionPipeline } from '../../analysis/index';
import {
  type EligibilityReport,
  type ExclusionReasonCode,
  type FileSnapshot,
  type ProjectSettings,
  type ScanScope,
} from '../../types/index';
import { createCancellation, type CancellationController } from './cancellation';
import type { WalkLimits } from './limits';
import { scan, type ScanOptions } from './scan';
import type { WalkProgress } from './walk';

/**
 * What the session reports as it works.
 *
 * `phase` matches `ScanProgressEvent.phase` in the bridge contract, deliberately:
 * this shape is translated to a message by the caller, so the two agreeing means
 * the translation is a rename and not a mapping with a default case.
 */
export interface SessionProgress {
  readonly phase: 'collecting' | 'analysing';
  readonly nodesVisited: number;
  /** 0–100, or `null` when no honest denominator exists yet. */
  readonly percent: number | null;
}

export interface SessionResult {
  readonly snapshot: FileSnapshot;
  /**
   * The pipeline's own output, not just its summary.
   *
   * Returned so a caller that needs per-node eligibility — the analysers do — does not
   * re-run a pass over every node in the file to get it back. The pipeline is O(n) over
   * a 250,000-node array; running it twice per scan is the kind of waste that is
   * invisible in a test and measurable in the editor.
   */
  readonly eligibility: EligibilityReport;
  readonly exclusions: readonly { readonly reason: ExclusionReasonCode; readonly count: number }[];
  readonly durationMs: number;
}

export interface SessionOptions {
  readonly scope: ScanScope;
  readonly settings: ProjectSettings;
  readonly onProgress?: (progress: SessionProgress) => void;
  readonly limits?: Partial<WalkLimits>;
  /** Injected in tests. Defaults to the real traversal. */
  readonly run?: (options: ScanOptions) => Promise<FileSnapshot>;
  /** Injected in tests. Defaults to `Date.now`. */
  readonly clock?: () => number;
}

/**
 * Minimum gap between progress messages, in milliseconds.
 *
 * `walk` already throttles by work — one callback per chunk, 2,000 nodes by
 * default. That is the wrong unit for a *message*: chunk duration varies by an
 * order of magnitude with node complexity, so on a simple file the same setting
 * that gives a comfortable four updates a second gives forty.
 *
 * Every one of those crosses `postMessage` and triggers a React render. 100 ms is
 * ten updates a second — past the point where a human reads individual numbers,
 * and comfortably inside the ~150 ms at which a progress bar starts to look stuck.
 */
export const PROGRESS_INTERVAL_MS = 100;

export class ScanInProgressError extends Error {
  constructor() {
    super('A scan is already running. Cancel it before starting another.');
    this.name = 'ScanInProgressError';
  }
}

export interface ScanSession {
  /**
   * Runs a traversal to completion, or to a cancellation.
   *
   * Rejects with {@link ScanInProgressError} if one is already running. Rejecting
   * is deliberate — queueing would leave a user who double-clicked waiting through
   * two full scans of a large file, and the second result would overwrite the first
   * for no reason anybody asked for.
   */
  run(options: SessionOptions): Promise<SessionResult>;
  /** Requests that the running traversal stop. A no-op when nothing is running. */
  cancel(): void;
  readonly running: boolean;
}

export function createScanSession(): ScanSession {
  let controller: CancellationController | null = null;

  return {
    get running() {
      return controller !== null;
    },

    cancel() {
      // Deliberately tolerant. The cancel arrives from a button the user can press
      // at any moment, including the frame after a scan finished. Throwing there
      // would turn a harmless race into an error toast.
      controller?.cancel();
    },

    async run(options: SessionOptions): Promise<SessionResult> {
      if (controller !== null) throw new ScanInProgressError();

      const clock = options.clock ?? Date.now;
      const runScan = options.run ?? scan;
      const startedAt = clock();

      const own = createCancellation();
      controller = own;

      // Set before the first emission, not after, so the very first progress
      // message is sent immediately rather than swallowed by the throttle.
      let lastEmit = Number.NEGATIVE_INFINITY;

      const report = (progress: SessionProgress, force: boolean): void => {
        const now = clock();
        if (!force && now - lastEmit < PROGRESS_INTERVAL_MS) return;
        lastEmit = now;
        options.onProgress?.(progress);
      };

      try {
        const snapshot = await runScan({
          scope: options.scope,
          token: own.token,
          ...(options.limits === undefined ? {} : { limits: options.limits }),
          onProgress: (walkProgress: WalkProgress) => {
            report(
              {
                phase: 'collecting',
                nodesVisited: walkProgress.nodesVisited,
                percent: pagePercent(walkProgress),
              },
              false,
            );
          },
        });

        // Forced: the analysing phase is one synchronous pass with no further
        // callbacks, so a throttled message here could be dropped and leave the UI
        // showing "collecting" until the result lands.
        report({ phase: 'analysing', nodesVisited: snapshot.nodes.length, percent: null }, true);

        const eligibility = runExclusionPipeline(snapshot, options.settings);

        return {
          snapshot: {
            ...snapshot,
            // The walk's own count reflects only the predicate it was given, which
            // at M2 includes everything. The pipeline is the authority on
            // eligibility, so its denominators replace the placeholder rather than
            // sitting beside it — two numbers for one idea is how a score and a
            // list stop agreeing.
            eligibleNodes: eligibility.eligibleNodes,
            stats: { ...snapshot.stats, excludedCount: countExcluded(eligibility.nodes) },
          },
          eligibility,
          exclusions: rankReasons(eligibility.excludedByReason),
          durationMs: clock() - startedAt,
        };
      } finally {
        // `finally`, so a thrown traversal does not wedge the session into a state
        // where every later scan is rejected as "already running".
        controller = null;
      }
    },
  };
}

/**
 * Pages, not nodes.
 *
 * The obvious denominator is the total node count, and it is not available: the
 * only way to know how many nodes a Figma file has is to walk it. Pages *are*
 * known up front, so `pagesScanned / totalPages` is a real fraction rather than an
 * invented one, and it steps rather than sweeps — which is honest about what is
 * being measured.
 *
 * Returns `null` for a selection or single-page scope, where one page means the bar
 * would sit at 0 and then jump to 100. `ScanProgressEvent.percent` is nullable
 * precisely so the UI can show an indeterminate state instead of a fake one.
 */
function pagePercent(progress: WalkProgress): number | null {
  if (progress.totalPages <= 1) return null;
  return Math.min(100, Math.round((progress.pagesScanned / progress.totalPages) * 100));
}

function countExcluded(nodes: readonly { readonly included: boolean }[]): number {
  let count = 0;
  for (const node of nodes) if (!node.included) count += 1;
  return count;
}

/** Descending by count, then by reason, so the order is stable across runs. */
function rankReasons(
  byReason: Readonly<Partial<Record<ExclusionReasonCode, number>>>,
): readonly { readonly reason: ExclusionReasonCode; readonly count: number }[] {
  // `Object.entries` widens the key to `string` and drops the optionality that
  // `Partial` added, so the reason is re-narrowed here. The values are genuinely
  // present: the pipeline only writes a key when it increments it.
  const entries = Object.entries(byReason) as [ExclusionReasonCode, number][];
  return entries
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count || (a.reason < b.reason ? -1 : 1));
}
