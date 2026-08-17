/**
 * Figma sandbox entry point — ARCHITECTURE.md §1.1.
 *
 * M2.4 slice: create the UI, persist its size, answer a ping, report runtime
 * capability, and run a real traversal with live progress and a working cancel.
 * No analysers and no mutation — M3 and M7.
 */

import {
  BridgeHandlerError,
  clampWindow,
  createBridgeServer,
  DEFAULT_SERIALISE_CEILING,
  PROTOCOL_VERSION,
  WINDOW,
  type Handlers,
  type MainToUi,
} from '../bridge/index';
import { DEFAULT_PROJECT_SETTINGS, DEFAULT_USER_SETTINGS, FREE_ENTITLEMENTS } from '../types/index';
import { analyse, analyseComponent } from '../analysis/index';
import type { Issue, NodeRef, ScanScope } from '../types/index';
import { createScanSession, ScanInProgressError } from './engine/session';
import { recordSnapshot } from './recorder';

/**
 * Window size is a property of the person, not the file — SETTINGS.md §2.
 * `clientStorage` is per-user and per-machine, which is exactly right for a
 * preference about how big someone likes their panel.
 */
const SIZE_KEY = 'ui.windowSize';

interface StoredSize {
  readonly width: number;
  readonly height: number;
}

function isStoredSize(value: unknown): value is StoredSize {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.width === 'number' && typeof v.height === 'number';
}

/**
 * Runtime feature detection — SPIKES.md S5.
 *
 * Answered on 8 Aug 2026: everything through ES2022 is present, `Object.groupBy`
 * (ES2024) is not. The probe stays because Figma's sandbox is versioned by their
 * client, so the reading is a snapshot rather than a contract. Re-checking costs
 * one plugin launch.
 *
 * Every lookup is untyped on purpose — a direct reference would only compile at
 * a `lib` level we are trying to verify, which is circular.
 */
function detectRuntime(): Record<string, boolean> {
  const g = globalThis as unknown as Record<string, unknown>;
  const fn = (owner: unknown, key: string): boolean =>
    typeof (owner as Record<string, unknown> | null)?.[key] === 'function';

  return {
    'Object.hasOwn': fn(Object, 'hasOwn'),
    'Object.groupBy': fn(Object, 'groupBy'),
    'Object.fromEntries': fn(Object, 'fromEntries'),
    'Array.prototype.at': fn(Array.prototype, 'at'),
    'Array.prototype.flat': fn(Array.prototype, 'flat'),
    'String.prototype.replaceAll': fn(String.prototype, 'replaceAll'),
    structuredClone: fn(g, 'structuredClone'),
    'Promise.allSettled': fn(Promise, 'allSettled'),
    Intl: typeof g.Intl === 'object',
    WeakRef: fn(g, 'WeakRef'),
  };
}

function send(message: MainToUi): void {
  figma.ui.postMessage(message);
}

/**
 * Persisting is debounced because a drag emits a message per pointer move, and
 * `clientStorage` writes are asynchronous. Without this, one drag queues dozens
 * of writes that all resolve after the user has stopped.
 */
let saveTimer: ReturnType<typeof setTimeout> | undefined;

function persistSize(size: StoredSize): void {
  if (saveTimer !== undefined) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    void figma.clientStorage.setAsync(SIZE_KEY, size).catch(() => {
      // A failed preference write is not worth interrupting the user for.
      // The size still applies for this session; it just will not be restored.
    });
  }, 300);
}

// The UI is created immediately at the default size rather than waiting on
// storage. Reading first would delay the panel appearing on every launch to
// save a single resize on some of them.
figma.showUI(__html__, {
  width: WINDOW.defaultWidth,
  height: WINDOW.defaultHeight,
  themeColors: true,
});

/**
 * Request handlers.
 *
 * Every request produces exactly one response. A request with no handler here
 * answers `not-implemented` rather than nothing at all — silence would leave the
 * UI waiting for its timeout, which reads as a frozen panel.
 *
 * `applyFix` and `export` are deliberately absent: they are declared in the contract
 * so it stays stable, and M7 fills them in.
 *
 * `scan` answered `not-implemented` through M2 on purpose — with no rules registered
 * the honest arithmetic was 100/100 on every file. M3 registered the colour analyser
 * and the scoring engine, so it answers for real from here.
 */
const perf = DEFAULT_USER_SETTINGS.performance;

/**
 * The issues from the most recent scan.
 *
 * Held so `requestOccurrences` can serve a window without re-scanning. This is the
 * *full* issue list including occurrence arrays — the thing `DATA_MODEL.md` §8 keeps
 * out of the summary payload precisely so it can stay here and be paged.
 *
 * Replaced wholesale on each scan rather than accumulated: occurrences from a previous
 * run reference nodes that may no longer exist, and serving them would send the user
 * to a layer that is not there.
 */
let lastIssues: readonly Issue[] = [];

/** Whether a node can be handed to `currentPage.selection` right now. */
function isSceneNodeOnCurrentPage(node: BaseNode): node is SceneNode {
  let cursor: BaseNode | null = node;
  while (cursor !== null) {
    if (cursor.type === 'PAGE') return cursor.id === figma.currentPage.id;
    cursor = cursor.parent;
  }
  return false;
}

const handlers: Handlers = {
  ping: (request) => ({ sentAt: request.sentAt }),

  // Settings and entitlements return their defaults at M1. Persistence is M6;
  // what matters now is that the shapes and the round trip are real, so the UI
  // can be built against them rather than against a mock.
  getEntitlements: () => ({ entitlements: FREE_ENTITLEMENTS }),

  getSettings: () => ({
    project: DEFAULT_PROJECT_SETTINGS,
    user: DEFAULT_USER_SETTINGS,
    // Project settings live in document plugin data and need edit access.
    //
    // Dev Mode is the only read-only state the API exposes ahead of a write —
    // there is no permissions query. A view-only *file* is indistinguishable
    // from an editable one until the write is attempted, so `setSettings`
    // surfaces `no-edit-access` when it fails rather than pretending to know
    // in advance. SETTINGS.md §2.
    canEditProject: figma.editorType !== 'dev',
  }),

  setSettings: () => {
    if (figma.editorType === 'dev') {
      throw new BridgeHandlerError(
        'no-edit-access',
        'Dev Mode is read-only. Project settings cannot be written here.',
      );
    }
    // Persistence is M6. The round trip is real now so the UI can be built
    // against it rather than against a mock.
    return {};
  },

  /**
   * Windowed occurrence fetch — `DATA_MODEL.md` §8 part 2, `UI_SPEC.md` §8.
   *
   * The summary payload carries one representative `NodeRef` per issue, because the
   * full arrays are what make it unbounded. The detail panel's "AFFECTED 31 layers"
   * list needs the rest, so it asks for a window rather than the whole set.
   *
   * Served from the last scan held in memory. There is no re-traversal and no re-
   * analysis: the issues already exist, and re-deriving them would make opening a
   * detail panel cost a full scan.
   */
  requestOccurrences: (request) => {
    const wanted = new Set(request.issueIds);
    // A negative offset would slice from the end of the array and return the wrong
    // layers with complete confidence. Clamped rather than trusted.
    const offset = Math.max(0, Math.trunc(request.offset));
    const limit = Math.max(0, Math.trunc(request.limit));

    let hasMore = false;
    const issues: { readonly issueId: string; readonly occurrences: readonly NodeRef[] }[] = [];

    for (const issue of lastIssues) {
      if (!wanted.has(issue.id)) continue;
      const window = issue.occurrences.slice(offset, offset + limit);
      if (issue.occurrences.length > offset + limit) hasMore = true;
      issues.push({ issueId: issue.id, occurrences: window });
    }

    return { issues, hasMore };
  },

  /**
   * Canvas sync — `UI_SPEC.md` §6.4.
   *
   * Three things this does not do, each deliberate. It does **not** take focus back
   * from the canvas; §6.4 is explicit that the user's next action is to look at the
   * layer. It does **not** prompt before changing page — the UI confirms first, and a
   * second prompt from here would be one too many. And it does **not** quietly drop
   * nodes it could not find.
   */
  revealNodes: async (request) => {
    const missing: string[] = [];
    const found: SceneNode[] = [];
    let pageChanged = false;

    if (request.pageId !== undefined && request.pageId !== figma.currentPage.id) {
      const page = await figma.getNodeByIdAsync(request.pageId);
      if (page?.type === 'PAGE') {
        await figma.setCurrentPageAsync(page);
        pageChanged = true;
      }
    }

    for (const id of request.nodeIds) {
      const node = await figma.getNodeByIdAsync(id);
      // A node that exists but is not on the current page cannot be selected, and
      // `figma.currentPage.selection` throws rather than ignoring it — so the check is
      // load-bearing, not defensive.
      if (node === null || node.removed || !isSceneNodeOnCurrentPage(node)) {
        missing.push(id);
        continue;
      }
      found.push(node);
    }

    if (found.length > 0) {
      figma.currentPage.selection = found;
      figma.viewport.scrollAndZoomIntoView(found);
    }

    return { selected: found.length, missing, pageChanged };
  },

  scan: async (request) => {
    const result = await traverse(request.scope);

    // The analysers and the score run here rather than in the session, because the
    // session's job is the traversal. `analyse` is pure and takes the eligibility the
    // session already computed, so nothing walks the file twice.
    const analysis = analyse(result.snapshot, {
      // ─────────────────────────────────────────────────────────────────────
      // TEMPORARY — M8 CMP-001 field verification, 16 August 2026. REVERT AFTER USE.
      //
      // `DSA-CMP-001` is `heuristic`, so `visibleIssues()` withholds it from the list
      // *and* the score by default. That is correct shipping behaviour and it is why
      // the validated 86 / Component 82 baseline never saw it — leaving the registry's
      // highest-weighted rule unproven against a real document.
      //
      // `DSA-LAY-001`, `DSA-LAY-003`, `DSA-COL-003` and `DSA-TYP-007` surface too, so
      // Colour and Typography *counts* will rise while their *scores* hold: those two
      // are non-scoring. Layout's score will move, because LAY-001 and LAY-003 score.
      //
      // There is no UI toggle yet (`setSettings` is still a stub, `SETTINGS.md` §8.2
      // owns the control), so this call site is the only place to flip it. Scoped to
      // the scan alone: `DEFAULT_PROJECT_SETTINGS` is untouched, so every test that
      // asserts the shipping default still asserts `false`.
      //
      // Revert with:  git revert --no-edit <this commit>
      // ─────────────────────────────────────────────────────────────────────
      project: { ...DEFAULT_PROJECT_SETTINGS, showHeuristicFindings: true },
      performance: perf,
      eligibility: result.eligibility,
    });

    lastIssues = analysis.issues;

    // The plugin console is the diagnostic channel `analysis/` cannot reach itself.
    // A category that produced nothing because it threw must not read as a category
    // that produced nothing because the file is clean.
    // ─────────────────────────────────────────────────────────────────────
    // TEMPORARY — M8 `DSA-CMP-001` field diagnostics. REVERT WITH THE TOGGLE.
    //
    // The heuristic pass returned zero CMP-001 findings on a real design system, and
    // a zero from an inferential rule cannot be read on its own: it looks identical
    // whether the rule worked, never ran, or was stopped at a gate. This prints where
    // the candidates went so the answer comes from the file rather than a guess.
    //
    // A second component pass, deliberately: it reuses the eligibility and snapshot
    // already computed, and keeping it out of `report.ts` means production carries no
    // diagnostic plumbing when this is reverted.
    // ─────────────────────────────────────────────────────────────────────
    const detached = analyseComponent(result.snapshot, {
      project: { ...DEFAULT_PROJECT_SETTINGS, showHeuristicFindings: true },
      performance: perf,
      eligibility: result.eligibility,
    }).detached;
    const { topCandidates, comparisons, ...counts } = detached;
    console.log(`[DSA-CMP-001 diagnostics] ${JSON.stringify(counts)}`);

    /**
     * **Every row carries the full prefix.** The first version indented the rows and
     * printed the prefix only on the header, so filtering the Figma console for
     * `DSA-CMP-001 top candidates` returned the header and nothing else — the four
     * comparisons were printed and then hidden by the filter. A diagnostic that
     * disappears under the filter a reader is told to use is worse than none.
     *
     * `comparisons`, not `topCandidates`: the positive-control fixture compares
     * several deliberately different frames against the *same* component, and every
     * one of those pairs is the evidence.
     */
    const n = (value: number): string => value.toFixed(3);
    console.log('[DSA-CMP-001 top candidates] score | shape | size | name | frame -> component');
    for (const c of comparisons) {
      console.log(
        `[DSA-CMP-001 top candidates] ${n(c.score)} | ${n(c.shape)} | ${n(c.size)} | ` +
          `${n(c.name)} | "${c.frameName}" -> "${c.componentName}" | bucket ${c.bucket} | ` +
          `tokens ${JSON.stringify(c.frameTokens)} vs ${JSON.stringify(c.componentTokens)} | ` +
          `children [${c.childScores.map(n).join(', ')}]`,
      );
    }
    if (comparisons.length === 0) {
      console.log(
        `[DSA-CMP-001 top candidates] none — ${String(counts.compared)} comparisons were made`,
      );
    }
    // Kept so the two views can be compared if they ever disagree.
    console.log(
      `[DSA-CMP-001 top candidates] (best-per-frame rows: ${String(topCandidates.length)})`,
    );

    for (const failure of analysis.failures) {
      console.error(`[analyser:${failure.analyser}] ${failure.message}`);
      figma.notify(`The ${failure.analyser} analyser failed. Other results are unaffected.`, {
        error: true,
      });
    }

    return { summary: analysis.summary };
  },

  recordSnapshot: async (request) => {
    const result = await traverse(request.scope);
    const { snapshot } = result;
    const recorded = recordSnapshot(
      snapshot,
      request.maxSerialisedNodes ?? DEFAULT_SERIALISE_CEILING,
    );

    return {
      stats: snapshot.stats,
      eligibleNodes: snapshot.eligibleNodes,
      exclusions: result.exclusions,
      pages: snapshot.pages,
      durationMs: result.durationMs,
      ...recorded,
    };
  },
};

/**
 * The one in-flight traversal.
 *
 * Module scope, because a `cancelScan` event arrives on a different message than
 * the request it interrupts. Anything narrower than this would mean the cancel had
 * nothing to reach.
 */
const session = createScanSession();

/**
 * Runs a traversal with progress and cancellation, for whichever handler asked.
 *
 * Shared by `scan` and `recordSnapshot`, which want the same traversal and different
 * things afterwards. Progress is emitted from inside, so the events interleave with the
 * walk rather than arriving in a burst after it — `server.emit` posts immediately and
 * the walk yields every chunk, which together are what keep the editor responsive.
 */
async function traverse(scope: ScanScope) {
  try {
    return await session.run({
      scope,
      settings: DEFAULT_PROJECT_SETTINGS,
      // From the settings tier that owns them, not from `DEFAULT_LIMITS`. The two hold
      // the same three numbers today, and taking them from here means a change in
      // SETTINGS.md reaches the traversal instead of quietly disagreeing with it.
      limits: {
        maxNodes: perf.maxNodes,
        chunkSize: perf.chunkSize,
        scanTimeoutMs: perf.scanTimeoutMs,
      },
      onProgress: (progress) => {
        server.emit({
          type: 'scanProgress',
          phase: progress.phase,
          nodesVisited: progress.nodesVisited,
          percent: progress.percent,
        });
      },
    });
  } catch (thrown) {
    // Translated rather than left to the generic `handler-failed`, so the UI can say
    // "a scan is already running" instead of showing a stack trace for a double-click.
    if (thrown instanceof ScanInProgressError) {
      throw new BridgeHandlerError('handler-failed', thrown.message);
    }
    throw thrown;
  }
}

const server = createBridgeServer({
  send,
  handlers,
  onEvent: (event) => {
    switch (event.type) {
      case 'uiReady':
        // The UI announces itself once its listener exists. Replying here rather
        // than sending eagerly at startup is the whole fix for the dropped
        // handshake — see the note on UiReadyEvent in bridge/protocol.ts.
        server.emit({
          type: 'ready',
          protocolVersion: PROTOCOL_VERSION,
          runtime: detectRuntime(),
        });
        return;

      case 'resize': {
        const size = clampWindow(event.width, event.height);
        figma.ui.resize(size.width, size.height);
        persistSize(size);
        return;
      }

      case 'cancelScan':
        // Tolerant of arriving with nothing running — the button is live whenever
        // the panel is, and a cancel one frame after a scan completed is a race the
        // user cannot avoid and should not be punished for.
        session.cancel();
        return;
    }
  },
  onMalformed: () => {
    // Ignored, never thrown on. A crash here takes the whole plugin down.
    // M1_PLAN W6 acceptance.
  },
});

figma.ui.onmessage = (raw: unknown): void => {
  server.receive(raw);
};

// No eager `ready` here. The iframe is not listening yet, and Figma drops
// messages sent to a UI with no handler — the send would succeed silently and
// the panel would wait forever. The reply is sent from the `uiReady` branch
// above instead.

// Restore the persisted size after the panel is already up.
void figma.clientStorage
  .getAsync(SIZE_KEY)
  .then((stored: unknown) => {
    if (!isStoredSize(stored)) return;
    const size = clampWindow(stored.width, stored.height);
    figma.ui.resize(size.width, size.height);
  })
  .catch(() => {
    // Corrupt or unreadable preference — the default size is already applied.
  });
