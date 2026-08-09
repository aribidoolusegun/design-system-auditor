/**
 * The requesting side — the iframe.
 *
 * **Transport and timer are injected.** `bridge/` compiles with no DOM and no
 * Figma lib, so `parent.postMessage` and `setTimeout` are not in scope here, and
 * that is deliberate rather than an obstacle: it keeps the layer provably
 * environment-agnostic and makes every timeout test deterministic without fake
 * timers or a real clock.
 */

import {
  isMainToUi,
  type BridgeError,
  type MainEvent,
  type MainToUi,
  type RequestFor,
  type RequestId,
  type RequestParams,
  type RequestType,
  type ResponseFor,
  type UiToMain,
} from './protocol';

/** The minimum a host must provide. Both environments have these. */
export interface Scheduler {
  setTimeout(callback: () => void, ms: number): number;
  clearTimeout(handle: number): void;
  now(): number;
}

export interface ClientOptions {
  /** Posts a message to the sandbox. */
  readonly send: (message: UiToMain) => void;
  readonly scheduler: Scheduler;
  /**
   * How long a request waits before rejecting. Default 10 s.
   *
   * A hung request is the failure mode that costs most to diagnose — the panel
   * looks alive and says nothing, which is exactly the bug the handshake race
   * produced. SPEC.md §6.2 requires it be surfaced.
   */
  readonly timeoutMs?: number;
  /** Called for every event that is not a response. */
  readonly onEvent?: (event: MainEvent) => void;
  /**
   * Called for inbound values that fail validation, and for responses whose
   * `requestId` matches nothing pending. Both are silent failures otherwise.
   */
  readonly onUnroutable?: (reason: 'malformed' | 'unmatched', value: unknown) => void;
}

/**
 * Per-request overrides.
 *
 * Added for M2.4, and the reason is worth recording: the client's default timeout is
 * 10 s, and the handshake tightens it to 3 s. A traversal is permitted 120 s by
 * `performance.scanTimeoutMs`, so a scan sent through the default would be abandoned
 * by the caller while the sandbox was still working — and the sandbox would then
 * finish and reply to a promise nobody was holding. The user would see a timeout on a
 * scan that in fact succeeded.
 *
 * A per-request override rather than a raised client default: 10 s is right for the
 * requests that should be instant, and losing that would hide a genuinely hung
 * `getSettings` for two minutes.
 */
export interface RequestOptions {
  /** Overrides {@link ClientOptions.timeoutMs} for this request alone. */
  readonly timeoutMs?: number;
}

/** Thrown — as a rejection — when a request fails or times out. */
export class BridgeRequestError extends Error {
  readonly code: BridgeError['code'];
  readonly requestId: RequestId;

  constructor(requestId: RequestId, error: BridgeError) {
    super(error.message);
    this.name = 'BridgeRequestError';
    this.code = error.code;
    this.requestId = requestId;
  }
}

interface Pending {
  readonly resolve: (response: never) => void;
  readonly reject: (error: BridgeRequestError) => void;
  readonly timer: number;
  readonly type: RequestType;
}

export interface BridgeClient {
  /**
   * Sends a request and resolves with the response paired to it.
   *
   * The return type is derived from the request type, so callers need no
   * narrowing and no assertion. A failure response rejects rather than resolving,
   * so an unchecked error cannot be mistaken for a result.
   */
  request<T extends RequestType>(
    request: RequestParams<T>,
    options?: RequestOptions,
  ): Promise<ResponseFor<T>>;
  /** Fire-and-forget. No reply is expected and none is waited for. */
  emit(event: Extract<UiToMain, { type: 'uiReady' | 'resize' | 'cancelScan' | 'runSpike' }>): void;
  /** Feed every inbound value here. Returns whether it was routed. */
  receive(value: unknown): boolean;
  /** In-flight requests. Used by tests and by leak assertions. */
  pendingCount(): number;
  /** Rejects everything in flight. Called when the UI unmounts. */
  dispose(): void;
}

const DEFAULT_TIMEOUT_MS = 10_000;

export function createBridgeClient(options: ClientOptions): BridgeClient {
  const { send, scheduler, onEvent, onUnroutable } = options;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const pending = new Map<RequestId, Pending>();
  let counter = 0;
  let disposed = false;

  /**
   * Monotonic and prefixed with the client's own start time.
   *
   * A bare counter would collide across a UI reload against the same sandbox:
   * request `3` from the new iframe would be settled by the stale response to
   * request `3` from the old one.
   */
  const nextRequestId = (): RequestId => {
    counter += 1;
    return `${String(scheduler.now())}-${String(counter)}`;
  };

  function settle(requestId: RequestId, entry: Pending): void {
    scheduler.clearTimeout(entry.timer);
    pending.delete(requestId);
  }

  return {
    request<T extends RequestType>(
      partial: RequestParams<T>,
      requestOptions?: RequestOptions,
    ): Promise<ResponseFor<T>> {
      if (disposed) {
        return Promise.reject(
          new BridgeRequestError('', {
            code: 'timeout',
            message: 'The bridge client is disposed.',
          }),
        );
      }

      const requestId = nextRequestId();
      const deadline = requestOptions?.timeoutMs ?? timeoutMs;

      return new Promise<ResponseFor<T>>((resolve, reject) => {
        const timer = scheduler.setTimeout(() => {
          pending.delete(requestId);
          reject(
            new BridgeRequestError(requestId, {
              code: 'timeout',
              message: `No response to "${partial.type}" within ${String(deadline)} ms.`,
            }),
          );
        }, deadline);

        pending.set(requestId, {
          resolve,
          reject,
          timer,
          type: partial.type,
        });

        // Sent only after the entry is registered. Posting first leaves a window
        // in which a synchronous reply — which a test double will produce — has
        // nothing to settle.
        //
        // The one assertion in the bridge, and it is a TypeScript limitation
        // rather than a modelling gap: TS cannot prove that
        // `{ type: T } & Omit<RequestFor<T>, 'type' | 'requestId'> & { requestId }`
        // reconstitutes `RequestFor<T>` for a *generic* T, because `Omit`
        // distributes over the union and the reassembly is not tracked back. Every
        // concrete call site is fully checked; only this reassembly is opaque.
        send({ ...partial, requestId } as RequestFor<T>);
      });
    },

    emit(event) {
      send(event);
    },

    receive(value: unknown): boolean {
      if (!isMainToUi(value)) {
        onUnroutable?.('malformed', value);
        return false;
      }

      const message: MainToUi = value;

      if (!('requestId' in message)) {
        onEvent?.(message);
        return true;
      }

      const entry = pending.get(message.requestId);
      if (entry === undefined) {
        // A late response to something already timed out, or a reply from a
        // previous UI instance. Dropping it silently is how a stale reply gets
        // mistaken for a dead bridge.
        onUnroutable?.('unmatched', value);
        return false;
      }

      settle(message.requestId, entry);

      if (message.type === 'error') {
        entry.reject(new BridgeRequestError(message.requestId, message.error));
        return true;
      }

      entry.resolve(message as never);
      return true;
    },

    pendingCount: () => pending.size,

    dispose(): void {
      disposed = true;
      for (const [requestId, entry] of pending) {
        scheduler.clearTimeout(entry.timer);
        entry.reject(
          new BridgeRequestError(requestId, {
            code: 'timeout',
            message: `The bridge client was disposed while "${entry.type}" was in flight.`,
          }),
        );
      }
      pending.clear();
    },
  };
}
