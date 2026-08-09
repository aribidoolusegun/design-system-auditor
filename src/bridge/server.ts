/**
 * The answering side — the sandbox.
 *
 * Transport is injected for the same reason as in `client.ts`: `bridge/` has no
 * Figma lib, so `figma.ui.postMessage` is not in scope, and keeping it out is
 * what lets the whole request/response path be tested with no Figma at all.
 *
 * **A handler may not fail silently.** Every request produces exactly one
 * response — a result, or an error carrying what went wrong. A request that
 * produces nothing leaves the UI waiting for its timeout, which reads to the
 * user as a frozen panel with no explanation.
 */

import {
  isUiToMain,
  type BridgeError,
  type BridgeErrorCode,
  type BridgeResponse,
  type MainToUi,
  type RequestFor,
  type RequestType,
  type ResponseFor,
  type UiEvent,
} from './protocol';

/**
 * What a handler returns: the response minus the fields the server fills in.
 *
 * `type` and `requestId` are the server's to set. A handler that could choose its
 * own `requestId` could break correlation, and one that could choose its own
 * `type` could answer `getSettings` with a `pong`.
 */
export type HandlerResult<T extends RequestType> = Omit<ResponseFor<T>, 'type' | 'requestId'>;

export type Handler<T extends RequestType> = (
  request: RequestFor<T>,
) => HandlerResult<T> | Promise<HandlerResult<T>>;

/** Partial by design: an unregistered request answers `not-implemented`. */
export type Handlers = {
  readonly [T in RequestType]?: Handler<T>;
};

export interface ServerOptions {
  readonly send: (message: MainToUi) => void;
  readonly handlers: Handlers;
  /** Called for every event. Events get no reply. */
  readonly onEvent?: (event: UiEvent) => void;
  /** Called for inbound values that fail validation. */
  readonly onMalformed?: (value: unknown) => void;
}

export interface BridgeServer {
  /** Feed every inbound value here. Returns whether it was handled. */
  receive(value: unknown): boolean;
  /** Pushes an event to the UI, unprompted. */
  emit(event: Extract<MainToUi, { type: 'ready' | 'scanProgress' | 'spikeResult' }>): void;
}

/** Maps a request type to the response type its success case must use. */
const RESPONSE_TYPE = {
  ping: 'pong',
  getEntitlements: 'entitlements',
  getSettings: 'settings',
  setSettings: 'settingsSaved',
  requestOccurrences: 'occurrences',
  scan: 'scanComplete',
  recordSnapshot: 'snapshotRecorded',
  applyFix: 'fixApplied',
  export: 'exportReady',
} as const satisfies Record<RequestType, BridgeResponse['type']>;

/**
 * Thrown by a handler that wants a specific error code rather than the generic
 * `handler-failed`.
 *
 * Without this every failure looks the same to the UI, which then cannot tell
 * "you cannot edit this file" — actionable, and the user's own doing — from "the
 * plugin broke", which is ours.
 */
export class BridgeHandlerError extends Error {
  readonly code: BridgeErrorCode;

  constructor(code: BridgeErrorCode, message: string) {
    super(message);
    this.name = 'BridgeHandlerError';
    this.code = code;
  }
}

function toBridgeError(thrown: unknown): BridgeError {
  if (thrown instanceof BridgeHandlerError) {
    return { code: thrown.code, message: thrown.message };
  }
  return {
    code: 'handler-failed',
    message: thrown instanceof Error ? thrown.message : String(thrown),
  };
}

export function createBridgeServer(options: ServerOptions): BridgeServer {
  const { send, handlers, onEvent, onMalformed } = options;

  function fail(requestId: string, error: BridgeError): void {
    send({ type: 'error', requestId, error });
  }

  function dispatch(request: RequestFor<RequestType>): void {
    const handler = handlers[request.type] as Handler<RequestType> | undefined;

    if (handler === undefined) {
      fail(request.requestId, {
        code: 'not-implemented',
        message: `"${request.type}" is declared in the contract but has no handler in this build.`,
      });
      return;
    }

    // Sync and async handlers go down one path. Promise.resolve on a plain value
    // is cheap, and having two paths is how one of them ends up without the
    // error handling.
    void Promise.resolve()
      .then(() => handler(request))
      .then((result) => {
        send({
          ...result,
          type: RESPONSE_TYPE[request.type],
          requestId: request.requestId,
        } as BridgeResponse);
      })
      .catch((thrown: unknown) => {
        fail(request.requestId, toBridgeError(thrown));
      });
  }

  return {
    receive(value: unknown): boolean {
      if (!isUiToMain(value)) {
        onMalformed?.(value);
        return false;
      }

      if ('requestId' in value) {
        dispatch(value);
        return true;
      }

      onEvent?.(value);
      return true;
    },

    emit(event) {
      send(event);
    },
  };
}
