/**
 * The message vocabulary across the sandbox/iframe boundary.
 *
 * ARCHITECTURE.md §4, DATA_MODEL.md §8. Pure declaration plus validators —
 * `bridge/` lives in the shared project with no DOM and no Figma lib, which is
 * what makes it provably environment-agnostic. Transport lives in `client.ts`
 * and `server.ts`, both of which take it as a parameter.
 *
 * **Everything here must be structured-clone safe:** plain objects, no classes,
 * no functions, no `Date`, no `Map`/`Set`. DATA_MODEL.md §1. A violation fails at
 * runtime, not compile time, so `protocol.test.ts` clones a sample of every
 * message.
 *
 * **Three shapes, not one.** A *request* expects exactly one *response* and
 * carries a `requestId` to pair them. An *event* is fire-and-forget and carries
 * no ID, because inventing one would imply a reply that never comes.
 */

import type {
  AuditReport,
  Entitlements,
  HealthScore,
  IssueHeader,
  IssueId,
  NodeRef,
  ProjectSettings,
  Recommendation,
  ScanScope,
  ScanStats,
  UserSettings,
} from '../types/index';

/**
 * Bumped on any breaking change to the shapes below.
 *
 * Sent on `ready` so a UI and a sandbox from different builds can detect the
 * mismatch. Figma caches plugin bundles, and the two halves are separate files —
 * a stale iframe against a fresh sandbox is a real state, and it presents as
 * inexplicable silence rather than an error.
 */
export const PROTOCOL_VERSION = 1;

export type RequestId = string;

// ── Errors ──────────────────────────────────────────────────────────────────

export type BridgeErrorCode =
  /** No handler registered for the request type. */
  | 'unknown-request'
  /** A handler threw. The message carries what it threw. */
  | 'handler-failed'
  /** No response arrived within the client's timeout. Client-side only. */
  | 'timeout'
  /** Declared in the contract but not implemented in this milestone. */
  | 'not-implemented'
  /** The file is view-only; project settings cannot be written. SETTINGS.md §2. */
  | 'no-edit-access';

export interface BridgeError {
  readonly code: BridgeErrorCode;
  readonly message: string;
}

// ── Requests · UI → main ────────────────────────────────────────────────────

interface RequestBase<T extends string> {
  readonly type: T;
  readonly requestId: RequestId;
}

/**
 * Liveness and latency.
 *
 * This replaces the earlier `nonce` field: `requestId` already does exactly
 * that job, and carrying both would be two names for one idea in a protocol
 * where every field is a compatibility surface.
 */
export interface PingRequest extends RequestBase<'ping'> {
  /** UI clock, milliseconds. Echoed so the UI can measure the round trip. */
  readonly sentAt: number;
}

export interface GetEntitlementsRequest extends RequestBase<'getEntitlements'> {
  readonly _?: never;
}

export interface GetSettingsRequest extends RequestBase<'getSettings'> {
  readonly _?: never;
}

/** Either half may be omitted; omitting both is a no-op, not an error. */
export interface SetSettingsRequest extends RequestBase<'setSettings'> {
  readonly project?: ProjectSettings;
  readonly user?: UserSettings;
}

/**
 * Windowed occurrence fetch — DATA_MODEL.md §8, part 2.
 *
 * Present from the first commit even though nothing populates it yet.
 * Retrofitting pagination into a shipped contract ripples through every list
 * component in the UI, and the payload arithmetic in §8 says it will be needed:
 * eight thousand issues averaging twelve occurrences is ~96,000 `NodeRef`s and
 * roughly 12 MB, which blocks both processes when cloned in one message.
 */
export interface RequestOccurrencesRequest extends RequestBase<'requestOccurrences'> {
  readonly issueIds: readonly IssueId[];
  readonly offset: number;
  readonly limit: number;
}

/** Declared, not implemented at M1. M2 fills it in. */
export interface ScanRequest extends RequestBase<'scan'> {
  readonly scope: ScanScope;
}

/** Declared, not implemented at M1. M7 fills it in. */
export interface ApplyFixRequest extends RequestBase<'applyFix'> {
  readonly issueId: IssueId;
  /** A subset of the issue's `applicableTo`; empty means all of it. */
  readonly nodeIds: readonly string[];
}

/** Declared, not implemented at M1. Paid — MONETISATION.md §1. */
export interface ExportRequest extends RequestBase<'export'> {
  readonly format: 'csv' | 'json';
}

export type BridgeRequest =
  | PingRequest
  | GetEntitlementsRequest
  | GetSettingsRequest
  | SetSettingsRequest
  | RequestOccurrencesRequest
  | ScanRequest
  | ApplyFixRequest
  | ExportRequest;

export type RequestType = BridgeRequest['type'];

// ── Responses · main → UI ───────────────────────────────────────────────────

interface ResponseBase<T extends string> {
  readonly type: T;
  /** Echoes the request. This is the only thing that pairs the two. */
  readonly requestId: RequestId;
}

export interface PongResponse extends ResponseBase<'pong'> {
  readonly sentAt: number;
}

export interface EntitlementsResponse extends ResponseBase<'entitlements'> {
  readonly entitlements: Entitlements;
}

export interface SettingsResponse extends ResponseBase<'settings'> {
  readonly project: ProjectSettings;
  readonly user: UserSettings;
  /** `false` in a view-only file: settings are read and applied, not written. */
  readonly canEditProject: boolean;
}

export interface SettingsSavedResponse extends ResponseBase<'settingsSaved'> {
  readonly _?: never;
}

export interface OccurrencesResponse extends ResponseBase<'occurrences'> {
  readonly issues: readonly {
    readonly issueId: IssueId;
    readonly occurrences: readonly NodeRef[];
  }[];
  readonly hasMore: boolean;
}

/**
 * The summary payload — DATA_MODEL.md §8, part 1.
 *
 * Score, stats, recommendations and issue *headers*. Deliberately not
 * `AuditReport`: the full report holds every occurrence of every issue, and that
 * is the payload the section exists to avoid sending in one message.
 */
export interface ScanSummary {
  readonly runId: string;
  readonly startedAt: string;
  readonly durationMs: number;
  readonly scope: ScanScope;
  readonly settingsHash: string;
  readonly stats: ScanStats;
  readonly score: HealthScore;
  readonly issues: readonly IssueHeader[];
  readonly recommendations: readonly Recommendation[];
}

export interface ScanCompleteResponse extends ResponseBase<'scanComplete'> {
  readonly summary: ScanSummary;
}

export interface FixAppliedResponse extends ResponseBase<'fixApplied'> {
  readonly applied: number;
  /** Locked layers, non-overridable instance properties. Never silent. */
  readonly skipped: number;
}

export interface ExportReadyResponse extends ResponseBase<'exportReady'> {
  readonly filename: string;
  readonly contents: string;
}

/** Any request can fail. This is the response for all of them. */
export interface ErrorResponse extends ResponseBase<'error'> {
  readonly error: BridgeError;
}

export type BridgeResponse =
  | PongResponse
  | EntitlementsResponse
  | SettingsResponse
  | SettingsSavedResponse
  | OccurrencesResponse
  | ScanCompleteResponse
  | FixAppliedResponse
  | ExportReadyResponse
  | ErrorResponse;

/**
 * Which response a given request expects on success.
 *
 * This is what makes `request('getSettings')` resolve to `SettingsResponse`
 * rather than the whole union, so the caller needs no narrowing and no
 * assertion. Failure is always {@link ErrorResponse} and is surfaced as a
 * rejection, never as a resolved value the caller might forget to check.
 */
export interface ResponseMap {
  readonly ping: PongResponse;
  readonly getEntitlements: EntitlementsResponse;
  readonly getSettings: SettingsResponse;
  readonly setSettings: SettingsSavedResponse;
  readonly requestOccurrences: OccurrencesResponse;
  readonly scan: ScanCompleteResponse;
  readonly applyFix: FixAppliedResponse;
  readonly export: ExportReadyResponse;
}

export type ResponseFor<T extends RequestType> = ResponseMap[T];

/** The request shape for a given type — used by handler signatures. */
export type RequestFor<T extends RequestType> = Extract<BridgeRequest, { type: T }>;

/**
 * A request as the caller supplies it: everything except the `requestId`, which
 * only the client may mint. Callers that could choose their own ID could collide
 * with an in-flight request and settle the wrong promise.
 */
export type RequestParams<T extends RequestType> = { readonly type: T } & Omit<
  RequestFor<T>,
  'requestId' | 'type'
>;

// ── Events · both directions, no reply ──────────────────────────────────────

/**
 * Sent by the UI as soon as its message listener is attached.
 *
 * **The handshake is UI-initiated, and it has to be.** `figma.showUI()` returns
 * immediately, but the iframe still has to load, parse, execute React, mount and
 * reach `addEventListener`. Figma does not queue `postMessage` for a UI that is
 * not yet listening, so a `ready` sent eagerly at startup is dropped in silence.
 *
 * This direction cannot race: `figma.ui.onmessage` is installed during synchronous
 * plugin startup, before the iframe can post anything at all.
 */
export interface UiReadyEvent {
  readonly type: 'uiReady';
}

/** The sandbox's reply to `uiReady`. Never sent unprompted. */
export interface ReadyEvent {
  readonly type: 'ready';
  readonly protocolVersion: number;
  /** Feature detection from S5 — which library APIs the sandbox provides. */
  readonly runtime: Readonly<Record<string, boolean>>;
}

/**
 * Only the sandbox can resize the plugin window, so the iframe reports the size
 * it wants and `main/` clamps and applies it.
 *
 * An event rather than a request: it fires continuously while dragging, and a
 * reply per frame would be noise.
 */
export interface ResizeEvent {
  readonly type: 'resize';
  readonly width: number;
  readonly height: number;
}

/** Progress during a scan. Declared now; M2 emits it. */
export interface ScanProgressEvent {
  readonly type: 'scanProgress';
  readonly phase: 'collecting' | 'analysing' | 'scoring';
  readonly nodesVisited: number;
  /** 0–100, or `null` when the total is not yet known. */
  readonly percent: number | null;
}

/**
 * Session A spike harness — **TEMPORARY**. Removed with `src/main/spikes/` when
 * W4 closes. SPIKE_RECOMMENDATIONS.md §7.
 */
export type SpikeAction =
  | 'S2:textnode'
  | 'S3'
  | 'S6'
  | 'S4:sync'
  | 'S4:async'
  | 'S4:per-node-commit'
  | 'S4:check:sync'
  | 'S4:check:async'
  | 'S4:check:per-node-commit'
  | 'S3:keys'
  | 'cleanup';

/** TEMPORARY — see {@link SpikeAction}. */
export interface RunSpikeEvent {
  readonly type: 'runSpike';
  readonly action: SpikeAction;
}

/** TEMPORARY — see {@link SpikeAction}. */
export interface SpikeResultEvent {
  readonly type: 'spikeResult';
  readonly section: {
    readonly id: string;
    readonly title: string;
    readonly results: readonly {
      readonly label: string;
      readonly ok: boolean;
      readonly detail: string;
    }[];
  };
}

/**
 * TEMPORARY — see {@link SpikeAction}.
 *
 * S2 is the one spike whose subject lives in the *iframe*: whether a sandboxed
 * frame may trigger a download is a property of the frame, not of the sandbox.
 * So the UI produces the section and hands it over, rather than asking `main/` to
 * produce one it cannot observe.
 *
 * Reported rather than rendered locally so every spike result travels one path
 * and appears in one place, and so `main/` can raise the toast — the iframe has
 * no `figma.notify`.
 */
export interface SpikeReportEvent {
  readonly type: 'spikeReport';
  readonly section: SpikeResultEvent['section'];
}

export type UiEvent = UiReadyEvent | ResizeEvent | RunSpikeEvent | SpikeReportEvent;
export type MainEvent = ReadyEvent | ScanProgressEvent | SpikeResultEvent;

export type UiToMain = BridgeRequest | UiEvent;
export type MainToUi = BridgeResponse | MainEvent;

// ── Validation at the boundary ──────────────────────────────────────────────

/**
 * Messages arrive as `unknown` from `postMessage`. Validating here rather than
 * trusting the declared type is what stops a malformed message crashing either
 * process — M1_PLAN.md W6 acceptance.
 *
 * The checks are structural and shallow by design. Deep validation of a settings
 * object would duplicate the schema and rot; the contract is that both ends are
 * built from the same source, and the boundary guard exists for garbage, not for
 * a dishonest peer.
 */

const REQUEST_TYPES: readonly RequestType[] = [
  'ping',
  'getEntitlements',
  'getSettings',
  'setSettings',
  'requestOccurrences',
  'scan',
  'applyFix',
  'export',
];

const RESPONSE_TYPES: readonly BridgeResponse['type'][] = [
  'pong',
  'entitlements',
  'settings',
  'settingsSaved',
  'occurrences',
  'scanComplete',
  'fixApplied',
  'exportReady',
  'error',
];

const UI_EVENT_TYPES: readonly UiEvent['type'][] = ['uiReady', 'resize', 'runSpike', 'spikeReport'];
const MAIN_EVENT_TYPES: readonly MainEvent['type'][] = ['ready', 'scanProgress', 'spikeResult'];

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

const isFiniteNumber = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v);

export function isBridgeRequest(value: unknown): value is BridgeRequest {
  const m = asRecord(value);
  if (m === null) return false;
  if (typeof m.type !== 'string' || !REQUEST_TYPES.includes(m.type as RequestType)) return false;
  // Without a usable requestId the response can never be delivered, so an
  // unidentified request is worse than no request — reject it here.
  if (typeof m.requestId !== 'string' || m.requestId === '') return false;

  switch (m.type as RequestType) {
    case 'ping':
      return isFiniteNumber(m.sentAt);
    case 'requestOccurrences':
      return Array.isArray(m.issueIds) && isFiniteNumber(m.offset) && isFiniteNumber(m.limit);
    case 'scan':
      return asRecord(m.scope) !== null;
    case 'applyFix':
      return typeof m.issueId === 'string' && Array.isArray(m.nodeIds);
    case 'export':
      return m.format === 'csv' || m.format === 'json';
    case 'getEntitlements':
    case 'getSettings':
    case 'setSettings':
      return true;
  }
}

export function isBridgeResponse(value: unknown): value is BridgeResponse {
  const m = asRecord(value);
  if (m === null) return false;
  if (typeof m.requestId !== 'string' || m.requestId === '') return false;
  return typeof m.type === 'string' && RESPONSE_TYPES.includes(m.type as BridgeResponse['type']);
}

export function isUiToMain(value: unknown): value is UiToMain {
  const m = asRecord(value);
  if (m === null) return false;
  if (typeof m.type !== 'string') return false;

  if (UI_EVENT_TYPES.includes(m.type as UiEvent['type'])) {
    if (m.type === 'resize') return isFiniteNumber(m.width) && isFiniteNumber(m.height);
    if (m.type === 'runSpike') return typeof m.action === 'string';
    if (m.type === 'spikeReport') return asRecord(m.section) !== null;
    return true;
  }
  return isBridgeRequest(value);
}

export function isMainToUi(value: unknown): value is MainToUi {
  const m = asRecord(value);
  if (m === null) return false;
  if (typeof m.type !== 'string') return false;

  if (MAIN_EVENT_TYPES.includes(m.type as MainEvent['type'])) {
    if (m.type === 'ready') return asRecord(m.runtime) !== null;
    if (m.type === 'spikeResult') return asRecord(m.section) !== null;
    if (m.type === 'scanProgress') return isFiniteNumber(m.nodesVisited);
    return true;
  }
  return isBridgeResponse(value);
}

// ── Window bounds ───────────────────────────────────────────────────────────

/** UI_SPEC.md §2.1. Shared so the UI can clamp while dragging. */
export const WINDOW = {
  defaultWidth: 480,
  defaultHeight: 640,
  minWidth: 380,
  minHeight: 440,
  maxWidth: 900,
  maxHeight: 900,
} as const;

export function clampWindow(width: number, height: number): { width: number; height: number } {
  return {
    width: Math.round(Math.min(WINDOW.maxWidth, Math.max(WINDOW.minWidth, width))),
    height: Math.round(Math.min(WINDOW.maxHeight, Math.max(WINDOW.minHeight, height))),
  };
}

/** Kept for the full report shape, which the bridge references but never sends whole. */
export type { AuditReport };
