/**
 * The traversal engine — `ARCHITECTURE.md` §3, §6.1.
 *
 * One walk produces one snapshot. `analysis/` reads it; nothing here knows a rule
 * exists, and the lint boundary keeps that true rather than trusted.
 */

export { createCancellation, NEVER_CANCELLED } from './cancellation';
export type { CancellationController, CancellationToken } from './cancellation';

export { DEFAULT_LIMITS, shouldStop } from './limits';
export type { StopReason, WalkLimits } from './limits';

export { resolveScope } from './scope';
export type { ScopeResolution } from './scope';

export { walk } from './walk';
export type { Eligibility, WalkHost, WalkOptions, WalkProgress } from './walk';
export type { CollectableNode, WalkablePage } from './walk-types';

export { createResolver, RESOLUTION_CONCURRENCY } from './resolve-main-component';
export type { MainComponentResult, ResolvableInstance, Resolver } from './resolve-main-component';

export { scan } from './scan';
export type { ScanOptions } from './scan';

export { createScanSession, PROGRESS_INTERVAL_MS, ScanInProgressError } from './session';
export type { ScanSession, SessionOptions, SessionProgress, SessionResult } from './session';
