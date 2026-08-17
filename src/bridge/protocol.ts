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
  EligibleNodeCounts,
  Entitlements,
  ExclusionReasonCode,
  HealthScore,
  IssueHeader,
  IssueId,
  NodeRef,
  PageSnapshot,
  ProjectSettings,
  Recommendation,
  RuleCount,
  ScanScope,
  ScanStats,
  SeverityTotals,
  SnapshotStats,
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

/**
 * Runs a traversal and hands the snapshot back as a JSON fixture — M2.4.
 *
 * `ARCHITECTURE.md` §7 calls for a snapshot recorder that "dumps a real file to a
 * fixture, which doubles as a debugging tool". This is it, and it is deliberately
 * **not** `scan`.
 *
 * **Why a separate request rather than reusing `scan`.** They are different
 * operations with different lifetimes. `scan` analyses and returns a report —
 * `ScanCompleteResponse.summary` requires a score, issues and recommendations,
 * none of which exist before M3. Recording returns the *input* to analysis. Making
 * M2 answer `scan` would have meant inventing a score, and with zero rules
 * registered every category has zero violations, so the honest arithmetic yields
 * 100/100 on every file. A tool whose first act is to certify a broken file as
 * perfect does not get a second chance.
 *
 * Both survive: `scan` is the product operation, this is the debugging one.
 */
export interface RecordSnapshotRequest extends RequestBase<'recordSnapshot'> {
  readonly scope: ScanScope;
  /**
   * Node ceiling for the returned JSON. Above it the metadata still comes back and
   * `json` is `null` — see {@link SnapshotRecordedResponse}.
   *
   * Optional; the handler applies {@link DEFAULT_SERIALISE_CEILING}.
   */
  readonly maxSerialisedNodes?: number;
}

/**
 * Selects nodes on the canvas and scrolls the viewport to them — `UI_SPEC.md` §6.4, M4.
 *
 * **A request, not an event**, unlike `cancelScan`. Selection can partly or wholly
 * fail: a node may have been deleted since the scan, or may live on another page. §6.4
 * and §12.4's connecting principle both demand that be said out loud rather than
 * absorbed — "silently doing less than promised is how a fix feature loses trust
 * permanently". The reply reports what was actually selected.
 *
 * The sandbox does **not** take focus back from the canvas when it runs. §6.4: the
 * user's next action is usually to look at the layer, and a plugin that yanks focus
 * makes that a fight.
 */
export interface RevealNodesRequest extends RequestBase<'revealNodes'> {
  readonly nodeIds: readonly string[];
  /**
   * The page the nodes are expected on.
   *
   * Supplied so the sandbox can switch pages when needed. §6.4 requires a confirmation
   * before a surprise page change, so the **UI** asks first and only then sends this —
   * the sandbox does not prompt.
   */
  readonly pageId?: string;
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
  | RecordSnapshotRequest
  | RevealNodesRequest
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
    /**
     * The rule's own `Issue.detail`, verbatim — `UI_SPEC.md` §8.
     *
     * **Here rather than on `IssueHeader`, and that is the whole point.** Carried on
     * every header it cost the 50,000-node benchmark 1,983 KB → 2,995 KB, a 51% rise in
     * a payload whose exclusion of `occurrences` exists precisely to keep it bounded —
     * paying it for 6,034 issues when the panel reads one at a time.
     *
     * This response is already per-issue, already on demand, and already awaited when
     * the panel opens, so the sentence arrives with the layers it describes at no
     * measurable cost and with no second round trip.
     *
     * Optional: absent when the rule wrote nothing. Not uniformly an imperative —
     * `DSA-TYP-003` is evidence only — so a consumer renders it as written.
     */
    readonly detail?: string;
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
  /**
   * Added at M4, and it should have been at M3.
   *
   * The scoring engine produced both from the start, and `analysis/report.ts` returned
   * them — but the *wire* type never declared them, so they crossed the boundary
   * untyped and no consumer could see them. Structural typing meant nothing failed:
   * the fields were present at runtime and invisible to the compiler, which is the
   * quietest way for a contract to be wrong.
   */
  readonly severityTotals: SeverityTotals;
  readonly ruleCounts: readonly RuleCount[];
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

/**
 * The outcome of a {@link RecordSnapshotRequest} — M2.4.
 *
 * **The metadata is unconditional; the fixture is not.** `DATA_MODEL.md` §8 warns
 * that structured-cloning a large payload blocks *both* processes, and a 50,000-node
 * snapshot serialises to tens of megabytes. So the counts always come back — they
 * are a few hundred bytes and they are what the M2 benchmark reads — and the JSON
 * only when the snapshot is small enough to be a sane fixture.
 *
 * That split is what lets one request serve both jobs: run a full-file traversal to
 * prove progress and cancellation work, and dump a page to disk as a test fixture.
 */
export interface SnapshotRecordedResponse extends ResponseBase<'snapshotRecorded'> {
  readonly stats: SnapshotStats;
  readonly eligibleNodes: EligibleNodeCounts;
  /** Exclusion reason → how many nodes carried it. Ordered by count, descending. */
  readonly exclusions: readonly { readonly reason: ExclusionReasonCode; readonly count: number }[];
  readonly pages: readonly PageSnapshot[];
  /** Wall clock for the whole operation: traversal, exclusions and serialisation. */
  readonly durationMs: number;
  /** The fixture, ready to write to `test/fixtures/snapshots/`. */
  readonly json: string | null;
  /** Why `json` is `null`, or `null` when it is populated. Never silently empty. */
  readonly omitted: 'above-ceiling' | 'cancelled' | null;
  /** UTF-16 length of `json`, or `null`. Reported so the caller need not measure. */
  readonly bytes: number | null;
}

/**
 * What the canvas actually did — `UI_SPEC.md` §6.4, M4.
 *
 * `missing` is the honest half. Nodes are identified from a snapshot taken at scan
 * time, and a designer may have deleted one since; reporting four of five selected
 * without saying so would quietly teach the user the list is unreliable.
 */
export interface NodesRevealedResponse extends ResponseBase<'nodesRevealed'> {
  readonly selected: number;
  /** IDs that no longer resolve to a node. Never silently dropped. */
  readonly missing: readonly string[];
  /** `true` when the sandbox had to change the current page to reach them. */
  readonly pageChanged: boolean;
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
  | SnapshotRecordedResponse
  | NodesRevealedResponse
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
  readonly recordSnapshot: SnapshotRecordedResponse;
  readonly revealNodes: NodesRevealedResponse;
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
 * Asks the sandbox to stop the traversal in flight — M2.4.
 *
 * **An event, and it cannot be anything else.** A request expects exactly one
 * response, and the scan whose cancellation this requests is *already* an
 * outstanding request. A `cancelScan` request would sit behind the very operation it
 * is trying to interrupt in any handler that awaits its work — which is every
 * honest implementation of a scan. Fire-and-forget is the only shape that arrives
 * while the sandbox is busy.
 *
 * Carries no scan identifier because only one traversal may be in flight;
 * `engine/session.ts` enforces that, and a second `scan` is rejected rather than
 * queued. If concurrent scans ever become a feature this gains an ID and the
 * protocol version is bumped.
 *
 * Cancelling is not failing: the scan resolves normally with
 * `stats.truncatedReason: 'cancelled'`. `DATA_MODEL.md` §9 — stopping is data.
 */
export interface CancelScanEvent {
  readonly type: 'cancelScan';
}

export type UiEvent = UiReadyEvent | ResizeEvent | CancelScanEvent;
export type MainEvent = ReadyEvent | ScanProgressEvent;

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

/**
 * The runtime type tables.
 *
 * Exported so tests can assert *over* them rather than restating them. A test that
 * hard-codes "there are twelve message types" passes forever after someone adds a
 * thirteenth — which is exactly how `bridge.test.ts`'s coverage guard came to be
 * vacuous through M1 and M2.
 *
 * These cannot silently drift from the type unions: the validator switches on the
 * union with no `default`, so a new member without a case fails to compile, and a
 * member missing from the table is rejected at the boundary by every test that sends
 * it.
 */
export const REQUEST_TYPES: readonly RequestType[] = [
  'ping',
  'getEntitlements',
  'getSettings',
  'setSettings',
  'requestOccurrences',
  'scan',
  'recordSnapshot',
  'revealNodes',
  'applyFix',
  'export',
];

export const RESPONSE_TYPES: readonly BridgeResponse['type'][] = [
  'pong',
  'entitlements',
  'settings',
  'settingsSaved',
  'occurrences',
  'scanComplete',
  'snapshotRecorded',
  'nodesRevealed',
  'fixApplied',
  'exportReady',
  'error',
];

export const UI_EVENT_TYPES: readonly UiEvent['type'][] = ['uiReady', 'resize', 'cancelScan'];
export const MAIN_EVENT_TYPES: readonly MainEvent['type'][] = ['ready', 'scanProgress'];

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
    case 'recordSnapshot':
      // An explicit ceiling must be usable. `undefined` means "apply the default";
      // a `0`, a negative or a NaN would silently record nothing and look like a
      // file with no nodes, so it is rejected at the boundary rather than clamped.
      if (m.maxSerialisedNodes !== undefined) {
        if (!isFiniteNumber(m.maxSerialisedNodes) || (m.maxSerialisedNodes as number) < 1) {
          return false;
        }
      }
      return asRecord(m.scope) !== null;
    case 'revealNodes':
      // An empty array is rejected: it is never a thing a user asked for, and treating
      // it as "select nothing" would clear the canvas selection as a side effect of a
      // bug somewhere upstream.
      return Array.isArray(m.nodeIds) && m.nodeIds.length > 0;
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
    if (m.type === 'scanProgress') return isFiniteNumber(m.nodesVisited);
    return true;
  }
  return isBridgeResponse(value);
}

/**
 * Default node ceiling for a *serialised* snapshot — M2.4.
 *
 * Not a performance limit; a usefulness one. A fixture exists to be read by a human
 * and asserted on in a test, and 20,000 nodes is already far past both. The 50,000-node
 * benchmark uses the synthetic generator in `test/synthetic.ts`, which never crosses
 * the bridge, so nothing needs this raised to measure performance.
 */
export const DEFAULT_SERIALISE_CEILING = 20_000;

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
