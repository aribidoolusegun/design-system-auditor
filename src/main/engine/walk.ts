/**
 * The traversal — `ARCHITECTURE.md` §6.1, `DATA_MODEL.md` §9.
 *
 * **One walk, many readers.** `ARCHITECTURE.md` §1.2 records that an earlier
 * design gave each scanner its own `scan()`, which the natural implementation
 * turns into seven full traversals — the difference between a working plugin and
 * a frozen editor. This walks once and produces a plain snapshot.
 *
 * **Iterative, with an explicit stack.** Not a stylistic choice: a deeply nested
 * Figma file is common — nested Auto Layout inside instances inside frames — and
 * recursion at 250,000 nodes risks a stack overflow inside QuickJS, which would
 * surface as the plugin dying with no message.
 *
 * **Pre-order, children pushed in reverse.** That yields document order *and*
 * guarantees `parentIndex[i] < i`, which is what lets an ancestry walk terminate
 * without a visited set. The guarantee is asserted in the tests rather than
 * assumed, because everything downstream relies on it.
 */

import {
  NO_PARENT,
  type EligibleNodeCounts,
  type FileSnapshot,
  type NodeSnapshot,
  type PageSnapshot,
  type RuleCategory,
  type ScanScope,
  type SnapshotStats,
} from '../../types/index';
import { collectNode } from '../collectors/node';
import type { CollectableNode, WalkablePage } from './walk-types';
import { NEVER_CANCELLED, type CancellationToken } from './cancellation';
import { DEFAULT_LIMITS, shouldStop, type StopReason, type WalkLimits } from './limits';

/**
 * What the eligibility predicate may say about a node.
 *
 * A boolean would be wrong. `ARCHITECTURE.md` §5's stages need both kinds of
 * skip: a name-pattern match excludes a node's whole subtree, while a
 * per-category exemption keeps the node and only narrows which denominators it
 * joins. Encoding that now means the pipeline drops in at M2.2 without changing
 * this signature.
 */
export type Eligibility = 'include' | 'exclude' | 'exclude-subtree';

export interface WalkProgress {
  readonly phase: 'collecting';
  readonly nodesVisited: number;
  readonly pagesScanned: number;
  readonly totalPages: number;
}

export interface WalkOptions {
  readonly scope: ScanScope;
  readonly limits?: Partial<WalkLimits>;
  readonly token?: CancellationToken;
  /** Called once per chunk, never per node — a per-node callback is its own bottleneck. */
  readonly onProgress?: (progress: WalkProgress) => void;
  /**
   * Decides whether a node joins the snapshot. Defaults to including everything.
   *
   * The seven-stage pipeline in `ARCHITECTURE.md` §5 implements this at M2.2. The
   * hook exists now so that landing it is a new module rather than a change to
   * the walk.
   */
  readonly eligibility?: (node: CollectableNode) => Eligibility;
  /**
   * Yields to the event loop between chunks. Injected for the same reason the
   * bridge injects its scheduler: it makes the chunking testable without real
   * time passing, and keeps the module free of an ambient assumption.
   */
  readonly yieldToEventLoop?: () => Promise<void>;
  /** Injected so a test can drive the timeout deterministically. */
  readonly now?: () => number;
}

export interface WalkHost {
  readonly fileName: string;
  /** Every page in scope, already loaded. Resolving scope is the caller's job. */
  pages(): Promise<readonly WalkablePage[]>;
}

interface Frame {
  readonly node: CollectableNode;
  readonly pageIndex: number;
  readonly depth: number;
  readonly parentIndex: number;
  readonly insideInstance: boolean;
  readonly ancestorHidden: boolean;
  readonly ancestorOpacity: number;
}

const CATEGORIES: readonly RuleCategory[] = [
  'colour',
  'typography',
  'layout',
  'spacing',
  'component',
  'variable',
];

const defaultYield = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

/**
 * Walks every page in scope and returns a snapshot.
 *
 * Never throws for a stopping condition — a ceiling, a timeout and a user
 * cancellation all return a partial snapshot with `truncated: true` and a reason.
 * A caller that has to distinguish "the user stopped this" from "something broke"
 * via exceptions will get it wrong; the flag makes it data.
 */
export async function walk(host: WalkHost, options: WalkOptions): Promise<FileSnapshot> {
  const limits: WalkLimits = { ...DEFAULT_LIMITS, ...options.limits };
  const token = options.token ?? NEVER_CANCELLED;
  const eligibility = options.eligibility ?? (() => 'include');
  const yieldNow = options.yieldToEventLoop ?? defaultYield;
  const now = options.now ?? Date.now;

  const startedAt = now();
  const nodes: NodeSnapshot[] = [];
  const parentIndex: number[] = [];
  const pages: PageSnapshot[] = [];

  let excludedCount = 0;
  let sinceYield = 0;

  const allPages = await host.pages();

  const report = (): void => {
    options.onProgress?.({
      phase: 'collecting',
      nodesVisited: nodes.length,
      pagesScanned: pages.length,
      totalPages: allPages.length,
    });
  };

  // Checked before any work, so a token cancelled while pages were loading is
  // honoured rather than producing a full scan nobody asked for.
  let stopped: StopReason | null = shouldStop({ collected: 0, startedAt }, limits, token, now());

  for (const [pageIndexRaw, page] of allPages.entries()) {
    if (stopped !== null) break;

    const pageIndex = pageIndexRaw;
    const nodesBefore = nodes.length;

    // Reverse, so popping yields document order. Document order is what makes
    // parentIndex[i] < i hold.
    const stack: Frame[] = [];
    for (let i = page.children.length - 1; i >= 0; i -= 1) {
      const child = page.children[i];
      if (child === undefined) continue;
      stack.push({
        node: child,
        pageIndex,
        depth: 0,
        parentIndex: NO_PARENT,
        insideInstance: false,
        ancestorHidden: false,
        ancestorOpacity: 1,
      });
    }

    while (stack.length > 0) {
      stopped = shouldStop({ collected: nodes.length, startedAt }, limits, token, now());
      if (stopped !== null) break;

      // Non-null by the loop guard; the fallback satisfies noUncheckedIndexedAccess
      // without an assertion.
      const frame = stack.pop();
      if (frame === undefined) break;

      const verdict = eligibility(frame.node);

      if (verdict === 'exclude-subtree') {
        excludedCount += 1;
        continue;
      }

      const hidden = frame.ancestorHidden || frame.node.visible === false;
      const opacity = frame.ancestorOpacity * (frame.node.opacity ?? 1);

      let myIndex: number;
      if (verdict === 'include') {
        myIndex = nodes.length;
        nodes.push(
          collectNode(frame.node, {
            pageIndex,
            depth: frame.depth,
            insideInstance: frame.insideInstance,
            effectivelyHidden: hidden,
            effectiveOpacity: opacity,
          }),
        );
        parentIndex.push(frame.parentIndex);
        sinceYield += 1;
      } else {
        excludedCount += 1;
        // An excluded node still has children worth collecting — a hidden wrapper
        // around visible content, say — so descend with the *parent's* index. The
        // excluded node leaves no hole in the tree.
        myIndex = frame.parentIndex;
      }

      const children = frame.node.children;
      if (children !== undefined) {
        const inInstance = frame.insideInstance || frame.node.type === 'INSTANCE';
        for (let i = children.length - 1; i >= 0; i -= 1) {
          const child = children[i];
          if (child === undefined) continue;
          stack.push({
            node: child,
            pageIndex,
            depth: frame.depth + 1,
            parentIndex: myIndex,
            insideInstance: inInstance,
            ancestorHidden: hidden,
            ancestorOpacity: opacity,
          });
        }
      }

      if (sinceYield >= limits.chunkSize) {
        sinceYield = 0;
        report();
        // Yield *after* reporting, so the UI has the number before the pause.
        await yieldNow();
      }
    }

    pages.push({ id: page.id, name: page.name, nodeCount: nodes.length - nodesBefore });
    report();
  }

  const durationMs = now() - startedAt;

  const stats: SnapshotStats = {
    nodesVisited: nodes.length,
    pagesScanned: pages.length,
    durationMs,
    truncated: stopped !== null,
    truncatedReason: stopped,
    excludedCount,
  };

  // Every category counts every collected node until M2.2's per-category
  // exemption mask exists. Correct for a run with no exclusions, and wrong in a
  // way that is visible rather than subtle once exclusions arrive.
  const eligibleNodes = Object.fromEntries(
    CATEGORIES.map((category) => [category, nodes.length]),
  ) as unknown as EligibleNodeCounts;

  return {
    schemaVersion: 1,
    capturedAt: new Date(startedAt).toISOString(),
    scope: options.scope,
    fileName: host.fileName,
    stats,
    eligibleNodes,
    pages,
    nodes,
    parentIndex,
    localStyles: [],
    localVariables: [],
    variableCollections: [],
  };
}
