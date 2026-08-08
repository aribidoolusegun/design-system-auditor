/**
 * Cancellation for the traversal — `ARCHITECTURE.md` §6.1.
 *
 * `AbortController` is a DOM API and `main/` compiles without the DOM lib, so
 * this is the same shape in about twenty lines. That constraint is deliberate:
 * anything reachable from `main/` must exist in QuickJS.
 *
 * **A cancelled scan is not a failed scan.** The user pressed Cancel on purpose,
 * so the walk returns what it has with `truncatedReason: 'cancelled'` rather than
 * throwing. Throwing would make the caller distinguish "the user stopped this"
 * from "something broke", and every caller would get it wrong at least once.
 */

export interface CancellationToken {
  readonly cancelled: boolean;
}

export interface CancellationController {
  readonly token: CancellationToken;
  cancel(): void;
}

export function createCancellation(): CancellationController {
  let cancelled = false;
  return {
    token: {
      get cancelled() {
        return cancelled;
      },
    },
    cancel() {
      cancelled = true;
    },
  };
}

/** A token that is never cancelled. Saves every caller an optional check. */
export const NEVER_CANCELLED: CancellationToken = { cancelled: false };
