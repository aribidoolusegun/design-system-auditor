import { describe, expect, it, vi } from 'vitest';
import { NO_PARENT, type ScanScope } from '../../types/index';
import { createCancellation } from './cancellation';
import { walk, type WalkHost, type WalkProgress } from './walk';
import type { CollectableNode, WalkablePage } from './walk-types';

/**
 * The walk, tested against plain objects with no Figma at all.
 *
 * That is the whole point of typing the collector structurally: `SceneNode`
 * satisfies `CollectableNode`, so `scope.ts` type-checks against the real API,
 * while every test here builds a tree out of object literals. No hundred-member
 * double, no mocking framework.
 */

const FILE_SCOPE: ScanScope = { kind: 'file' };

/** A node. Children given as a nested array for readability at the call site. */
function node(
  id: string,
  type = 'FRAME',
  children: readonly CollectableNode[] = [],
  extra: Partial<CollectableNode> = {},
): CollectableNode {
  return { id, name: id, type, children, ...extra };
}

function page(id: string, children: readonly CollectableNode[]): WalkablePage {
  return { id, name: id, children };
}

function host(...pages: readonly WalkablePage[]): WalkHost {
  return { fileName: 'Test File', pages: () => Promise.resolve(pages) };
}

/** A balanced tree of a known size, for chunking and ceiling tests. */
function tree(prefix: string, breadth: number, depth: number): CollectableNode {
  const children =
    depth === 0
      ? []
      : Array.from({ length: breadth }, (_, i) =>
          tree(`${prefix}-${String(i)}`, breadth, depth - 1),
        );
  return node(prefix, 'FRAME', children);
}

function countNodes(n: CollectableNode): number {
  return 1 + (n.children ?? []).reduce((sum, child) => sum + countNodes(child), 0);
}

/** Never yields for real — chunking is exercised without any time passing. */
const noYield = (): Promise<void> => Promise.resolve();

describe('walk · traversal shape', () => {
  it('visits every node on every page', async () => {
    const snapshot = await walk(
      host(
        page('page-1', [node('a', 'FRAME', [node('a1'), node('a2')])]),
        page('page-2', [node('b')]),
      ),
      { scope: FILE_SCOPE, yieldToEventLoop: noYield },
    );

    expect(snapshot.nodes.map((n) => n.id)).toEqual(['a', 'a1', 'a2', 'b']);
    expect(snapshot.stats.nodesVisited).toBe(4);
    expect(snapshot.stats.pagesScanned).toBe(2);
  });

  it('emits nodes in document order', async () => {
    // Children are pushed in reverse so popping restores document order. Getting
    // this backwards is invisible in a count and wrong in every ancestry walk.
    const snapshot = await walk(
      host(page('p', [node('first', 'FRAME', [node('first-a'), node('first-b')]), node('second')])),
      { scope: FILE_SCOPE, yieldToEventLoop: noYield },
    );

    expect(snapshot.nodes.map((n) => n.id)).toEqual(['first', 'first-a', 'first-b', 'second']);
  });

  /**
   * The invariant everything downstream rests on. `parentIndex[i] < i` is what
   * lets an ancestry walk terminate without a visited set — so if it ever breaks,
   * the failure is an infinite loop in an analyser rather than a wrong number here.
   */
  it('guarantees parentIndex[i] < i for every node', async () => {
    const snapshot = await walk(host(page('p', [tree('root', 3, 4)])), {
      scope: FILE_SCOPE,
      yieldToEventLoop: noYield,
    });

    expect(snapshot.nodes.length).toBeGreaterThan(100);
    snapshot.parentIndex.forEach((parent, index) => {
      expect(parent).toBeLessThan(index);
    });
  });

  it('keeps parentIndex parallel to nodes', async () => {
    const snapshot = await walk(host(page('p', [tree('root', 2, 3)])), {
      scope: FILE_SCOPE,
      yieldToEventLoop: noYield,
    });
    expect(snapshot.parentIndex).toHaveLength(snapshot.nodes.length);
  });

  it('marks a page-level node as having no parent', async () => {
    const snapshot = await walk(host(page('p', [node('top', 'FRAME', [node('child')])])), {
      scope: FILE_SCOPE,
      yieldToEventLoop: noYield,
    });

    expect(snapshot.parentIndex[0]).toBe(NO_PARENT);
    expect(snapshot.parentIndex[1]).toBe(0);
  });

  it('records depth relative to the page', async () => {
    const snapshot = await walk(
      host(page('p', [node('a', 'FRAME', [node('b', 'FRAME', [node('c')])])])),
      { scope: FILE_SCOPE, yieldToEventLoop: noYield },
    );
    expect(snapshot.nodes.map((n) => n.depth)).toEqual([0, 1, 2]);
  });

  it('attributes each node to its page and counts per page', async () => {
    const snapshot = await walk(host(page('p1', [node('a'), node('b')]), page('p2', [node('c')])), {
      scope: FILE_SCOPE,
      yieldToEventLoop: noYield,
    });

    expect(snapshot.nodes.map((n) => n.pageIndex)).toEqual([0, 0, 1]);
    expect(snapshot.pages.map((p) => p.nodeCount)).toEqual([2, 1]);
  });

  it('handles an empty document without special-casing', async () => {
    const snapshot = await walk(host(), { scope: FILE_SCOPE, yieldToEventLoop: noYield });
    expect(snapshot.nodes).toHaveLength(0);
    expect(snapshot.stats.truncated).toBe(false);
  });

  it('handles a deep chain without recursing', async () => {
    // 5,000 deep. A recursive walk would overflow the stack in QuickJS and the
    // plugin would die with no message — this is the test that would catch it.
    let deepest = node('leaf');
    for (let i = 0; i < 5_000; i += 1) deepest = node(`n-${String(i)}`, 'FRAME', [deepest]);

    const snapshot = await walk(host(page('p', [deepest])), {
      scope: FILE_SCOPE,
      yieldToEventLoop: noYield,
    });

    expect(snapshot.nodes).toHaveLength(5_001);
    expect(snapshot.nodes.at(-1)?.depth).toBe(5_000);
  });
});

describe('walk · inherited context', () => {
  it('marks a hidden node and everything beneath it as effectively hidden', async () => {
    const snapshot = await walk(
      host(
        page('p', [
          node('hidden', 'FRAME', [node('child', 'FRAME', [node('grandchild')])], {
            visible: false,
          }),
        ]),
      ),
      { scope: FILE_SCOPE, yieldToEventLoop: noYield },
    );

    // `visible` stays the node's own value; `effectivelyHidden` is inherited. The
    // exclusion pipeline needs both — a visible child of a hidden parent is still
    // invisible on the canvas, and that is what a user sees.
    expect(snapshot.nodes.map((n) => n.visible)).toEqual([false, true, true]);
    expect(snapshot.nodes.map((n) => n.effectivelyHidden)).toEqual([true, true, true]);
  });

  it('multiplies opacity down the tree', async () => {
    const snapshot = await walk(
      host(
        page('p', [
          node('half', 'FRAME', [node('quarter', 'FRAME', [node('eighth')], { opacity: 0.5 })], {
            opacity: 0.5,
          }),
        ]),
      ),
      { scope: FILE_SCOPE, yieldToEventLoop: noYield },
    );

    expect(snapshot.nodes.map((n) => n.effectiveOpacity)).toEqual([0.5, 0.25, 0.25]);
  });

  it('marks everything inside an instance, but not the instance itself', async () => {
    const snapshot = await walk(
      host(page('p', [node('inst', 'INSTANCE', [node('inner', 'FRAME', [node('deeper')])])])),
      { scope: FILE_SCOPE, yieldToEventLoop: noYield },
    );

    // Stage 5 of the exclusion pipeline distinguishes an instance from its
    // internals, so the instance must not be marked as inside itself.
    expect(snapshot.nodes.map((n) => n.insideInstance)).toEqual([false, true, true]);
  });
});

describe('walk · chunking and progress', () => {
  it('yields once per chunk, not once per node', async () => {
    const yielded = vi.fn(() => Promise.resolve());
    const total = countNodes(tree('root', 3, 4));

    await walk(host(page('p', [tree('root', 3, 4)])), {
      scope: FILE_SCOPE,
      limits: { chunkSize: 10 },
      yieldToEventLoop: yielded,
    });

    expect(yielded.mock.calls.length).toBe(Math.floor(total / 10));
  });

  it('reports progress with a running count', async () => {
    const progress: WalkProgress[] = [];

    await walk(host(page('p', [tree('root', 3, 3)])), {
      scope: FILE_SCOPE,
      limits: { chunkSize: 5 },
      yieldToEventLoop: noYield,
      onProgress: (p) => progress.push(p),
    });

    expect(progress.length).toBeGreaterThan(1);
    expect(progress[0]?.phase).toBe('collecting');

    // Monotonic non-decreasing: a progress bar that goes backwards reads as a bug
    // in the scan. Expressed as "already sorted" rather than a pairwise loop,
    // which needs no index assertions.
    const counts = progress.map((p) => p.nodesVisited);
    expect(counts).toEqual([...counts].sort((a, b) => a - b));

    expect(progress.at(-1)?.totalPages).toBe(1);
  });

  it('reports before yielding, so the UI has the number before the pause', async () => {
    const order: string[] = [];

    await walk(host(page('p', [tree('root', 4, 2)])), {
      scope: FILE_SCOPE,
      limits: { chunkSize: 3 },
      onProgress: () => order.push('progress'),
      yieldToEventLoop: () => {
        order.push('yield');
        return Promise.resolve();
      },
    });

    expect(order.slice(0, 2)).toEqual(['progress', 'yield']);
  });

  it('reports once per page even when a page is smaller than a chunk', async () => {
    const progress: WalkProgress[] = [];
    await walk(host(page('p1', [node('a')]), page('p2', [node('b')])), {
      scope: FILE_SCOPE,
      limits: { chunkSize: 1_000 },
      yieldToEventLoop: noYield,
      onProgress: (p) => progress.push(p),
    });

    expect(progress.map((p) => p.pagesScanned)).toEqual([1, 2]);
  });
});

describe('walk · stopping', () => {
  it('stops at maxNodes and says so', async () => {
    const snapshot = await walk(host(page('p', [tree('root', 3, 5)])), {
      scope: FILE_SCOPE,
      limits: { maxNodes: 50 },
      yieldToEventLoop: noYield,
    });

    expect(snapshot.nodes).toHaveLength(50);
    expect(snapshot.stats.truncated).toBe(true);
    expect(snapshot.stats.truncatedReason).toBe('max-nodes');
  });

  it('stops on cancellation and reports the user, not a ceiling', async () => {
    const cancellation = createCancellation();
    let seen = 0;

    const snapshot = await walk(host(page('p', [tree('root', 3, 5)])), {
      scope: FILE_SCOPE,
      token: cancellation.token,
      limits: { chunkSize: 5 },
      yieldToEventLoop: noYield,
      onProgress: () => {
        seen += 1;
        if (seen === 2) cancellation.cancel();
      },
    });

    expect(snapshot.stats.truncated).toBe(true);
    expect(snapshot.stats.truncatedReason).toBe('cancelled');
    // Partial, not empty: what was collected before Cancel is still worth having.
    expect(snapshot.nodes.length).toBeGreaterThan(0);
  });

  it('does not throw on cancellation', async () => {
    const cancellation = createCancellation();
    cancellation.cancel();

    // Throwing would make every caller distinguish "the user stopped this" from
    // "something broke", and they would get it wrong at least once.
    await expect(
      walk(host(page('p', [node('a')])), {
        scope: FILE_SCOPE,
        token: cancellation.token,
        yieldToEventLoop: noYield,
      }),
    ).resolves.toMatchObject({ stats: { truncatedReason: 'cancelled' } });
  });

  it('honours a token cancelled before the walk starts', async () => {
    const cancellation = createCancellation();
    cancellation.cancel();

    const snapshot = await walk(host(page('p', [tree('root', 3, 3)])), {
      scope: FILE_SCOPE,
      token: cancellation.token,
      yieldToEventLoop: noYield,
    });

    expect(snapshot.nodes).toHaveLength(0);
    expect(snapshot.stats.truncatedReason).toBe('cancelled');
  });

  it('stops on timeout', async () => {
    let clock = 1_000;
    const snapshot = await walk(host(page('p', [tree('root', 3, 5)])), {
      scope: FILE_SCOPE,
      limits: { scanTimeoutMs: 100 },
      yieldToEventLoop: noYield,
      now: () => {
        clock += 5;
        return clock;
      },
    });

    expect(snapshot.stats.truncated).toBe(true);
    expect(snapshot.stats.truncatedReason).toBe('timeout');
  });

  it('reports cancellation ahead of a timeout when both apply', async () => {
    // Telling someone their scan timed out when they cancelled it is a small lie
    // that makes the tool feel broken.
    const cancellation = createCancellation();
    cancellation.cancel();
    let clock = 0;

    const snapshot = await walk(host(page('p', [node('a')])), {
      scope: FILE_SCOPE,
      limits: { scanTimeoutMs: 1 },
      token: cancellation.token,
      yieldToEventLoop: noYield,
      now: () => {
        clock += 1_000;
        return clock;
      },
    });

    expect(snapshot.stats.truncatedReason).toBe('cancelled');
  });

  it('reports truncated: false on a complete walk', async () => {
    const snapshot = await walk(host(page('p', [node('a')])), {
      scope: FILE_SCOPE,
      yieldToEventLoop: noYield,
    });
    expect(snapshot.stats.truncated).toBe(false);
    expect(snapshot.stats.truncatedReason).toBeNull();
  });
});

describe('walk · eligibility hook', () => {
  it('includes everything by default', async () => {
    const snapshot = await walk(host(page('p', [node('a', 'FRAME', [node('b')])])), {
      scope: FILE_SCOPE,
      yieldToEventLoop: noYield,
    });
    expect(snapshot.nodes).toHaveLength(2);
    expect(snapshot.stats.excludedCount).toBe(0);
  });

  it('excludes a node but keeps its children, re-parented', async () => {
    const snapshot = await walk(
      host(page('p', [node('keep', 'FRAME', [node('drop', 'GROUP', [node('grandchild')])])])),
      {
        scope: FILE_SCOPE,
        yieldToEventLoop: noYield,
        eligibility: (n) => (n.id === 'drop' ? 'exclude' : 'include'),
      },
    );

    expect(snapshot.nodes.map((n) => n.id)).toEqual(['keep', 'grandchild']);
    // The grandchild's parent is now `keep`. An excluded node must leave no hole:
    // a dangling index would break every ancestry walk downstream.
    expect(snapshot.parentIndex).toEqual([NO_PARENT, 0]);
    expect(snapshot.stats.excludedCount).toBe(1);
  });

  it('excludes a whole subtree when asked', async () => {
    const snapshot = await walk(
      host(page('p', [node('keep'), node('icon', 'FRAME', [node('path-1'), node('path-2')])])),
      {
        scope: FILE_SCOPE,
        yieldToEventLoop: noYield,
        eligibility: (n) => (n.id === 'icon' ? 'exclude-subtree' : 'include'),
      },
    );

    expect(snapshot.nodes.map((n) => n.id)).toEqual(['keep']);
    // One rejection, not three: the children were never visited, so counting them
    // would overstate what the pipeline actually examined.
    expect(snapshot.stats.excludedCount).toBe(1);
  });
});

describe('walk · snapshot envelope', () => {
  it('records the scope, file name and a capture timestamp', async () => {
    const snapshot = await walk(host(page('p', [node('a')])), {
      scope: { kind: 'page', pageId: 'p' },
      yieldToEventLoop: noYield,
      now: () => 1_700_000_000_000,
    });

    expect(snapshot.scope).toEqual({ kind: 'page', pageId: 'p' });
    expect(snapshot.fileName).toBe('Test File');
    expect(snapshot.capturedAt).toBe(new Date(1_700_000_000_000).toISOString());
  });

  it('leaves the catalogues empty — walk knows nothing about styles', async () => {
    // `scan()` merges them. Keeping `walk` a function of pages alone is what makes
    // it testable with four object literals.
    const snapshot = await walk(host(page('p', [node('a')])), {
      scope: FILE_SCOPE,
      yieldToEventLoop: noYield,
    });
    expect(snapshot.localStyles).toEqual([]);
    expect(snapshot.localVariables).toEqual([]);
  });

  it('counts every category denominator as every collected node, for now', async () => {
    const snapshot = await walk(host(page('p', [node('a'), node('b')])), {
      scope: FILE_SCOPE,
      yieldToEventLoop: noYield,
    });

    // M2.2's per-category exemption mask replaces this. Correct today because
    // nothing is excluded, and visibly wrong rather than subtly wrong once it is.
    expect(snapshot.eligibleNodes).toEqual({
      colour: 2,
      typography: 2,
      layout: 2,
      spacing: 2,
      component: 2,
      variable: 2,
    });
  });
});
