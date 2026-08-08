/**
 * The ceilings a walk stops at — `SETTINGS.md` §7.
 *
 * Separated from the walk so the stopping rules can be read, tested and reasoned
 * about without the traversal around them. Each one exists because an unbounded
 * walk on a pathological file is indistinguishable from a hung plugin.
 */

import type { CancellationToken } from './cancellation';

export interface WalkLimits {
  /** Hard ceiling on collected nodes. Default 250,000 — `performance.maxNodes`. */
  readonly maxNodes: number;
  /** Nodes between yields to the event loop. Default 2,000 — `performance.chunkSize`. */
  readonly chunkSize: number;
  /** Wall-clock ceiling in milliseconds. Default 120,000 — `performance.scanTimeoutMs`. */
  readonly scanTimeoutMs: number;
}

export const DEFAULT_LIMITS: WalkLimits = {
  maxNodes: 250_000,
  chunkSize: 2_000,
  scanTimeoutMs: 120_000,
};

export type StopReason = 'max-nodes' | 'timeout' | 'cancelled';

/**
 * Why the walk should stop, or `null` to continue.
 *
 * Cancellation is checked **first**. A run that has both timed out and been
 * cancelled should report the user's action, not the ceiling — telling someone
 * their scan timed out when they cancelled it is a small lie that makes the tool
 * feel broken.
 */
export function shouldStop(
  state: { readonly collected: number; readonly startedAt: number },
  limits: WalkLimits,
  token: CancellationToken,
  now: number,
): StopReason | null {
  if (token.cancelled) return 'cancelled';
  if (state.collected >= limits.maxNodes) return 'max-nodes';
  if (now - state.startedAt >= limits.scanTimeoutMs) return 'timeout';
  return null;
}
