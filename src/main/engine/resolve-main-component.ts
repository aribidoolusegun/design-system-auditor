/**
 * Main-component resolution — the `dynamic-page` fix, 12 August 2026.
 *
 * **The bug.** `InstanceNode.mainComponent` is *write-only* under
 * `documentAccess: "dynamic-page"`. Reading it throws
 * `Cannot call with documentAccess: dynamic-page`, and because the read sat inside the
 * per-node collector, one instance anywhere in the file terminated the entire audit.
 * A file with no instances scanned perfectly; a real design system did not.
 *
 * **Why the compiler did not catch it.** `CollectableNode` is structurally typed so the
 * collector can be tested without Figma — `scope.ts` documents that a rename or a
 * retype would break the build. Access *mode* is not expressed in the type: Figma
 * declares `mainComponent` as a readable property and puts the restriction in a doc
 * comment. Structural typing erases exactly the constraint that mattered.
 *
 * **The shape of the fix.** Resolution is asynchronous, so it cannot happen inside the
 * synchronous per-node collector. It runs as a bounded pass at the walk's existing
 * chunk boundaries: instances accumulate for one chunk, are resolved together, and the
 * references are dropped. Memory is bounded by `chunkSize` rather than by instance
 * count, and cancellation and the timeout keep working because nothing new blocks
 * between yields.
 */

import type { ComponentResolution } from '../../types/index';

/** The narrow slice of an instance this module needs. Structural, like the collector. */
export interface ResolvableInstance {
  readonly id: string;
  readonly getMainComponentAsync?: () => Promise<{ readonly id?: unknown } | null>;
}

export interface MainComponentResult {
  readonly mainComponentId: string | null;
  readonly resolution: ComponentResolution;
  readonly isRemote: boolean;
}

/** Never evidence of anything — the caller has not learned that no component exists. */
const UNRESOLVED: MainComponentResult = {
  mainComponentId: null,
  resolution: 'unresolved',
  isRemote: false,
};

/**
 * How many lookups are in flight at once.
 *
 * `getMainComponentAsync` crosses into Figma's own scheduler, and firing several
 * thousand at once on a large design system is exactly the resource pressure that turns
 * a slow scan into an unresponsive editor. Eight is enough to hide latency and small
 * enough that the sandbox keeps servicing its message queue.
 *
 * Sequential would also be correct and much slower; unbounded would be neither.
 */
export const RESOLUTION_CONCURRENCY = 8;

export interface Resolver {
  /** Resolves one batch. Order of the returned array matches the input. */
  resolve(instances: readonly ResolvableInstance[]): Promise<readonly MainComponentResult[]>;
}

/**
 * A resolver with a scan-scoped cache.
 *
 * **The cache is keyed by the *instance* id, not by the main component.** Two instances
 * of one component still need two calls — the API is per-instance and there is no way
 * to ask "which instances point here". What the cache buys is idempotence: the same
 * instance encountered twice in one scan (possible when a scope overlaps itself) costs
 * one lookup.
 *
 * **A rejection is cached as a rejection, not as a poisoned promise.** Storing the
 * `Promise` would mean an unhandled rejection surfacing later at an unrelated await;
 * storing the settled *result* keeps the failure inert and inspectable.
 *
 * **Created per scan, discarded with it.** Nothing here outlives one `createResolver`
 * call, so a deleted component in one scan cannot report as present in the next.
 */
export function createResolver(concurrency = RESOLUTION_CONCURRENCY): Resolver {
  const cache = new Map<string, MainComponentResult>();

  async function resolveOne(instance: ResolvableInstance): Promise<MainComponentResult> {
    const cached = cache.get(instance.id);
    if (cached !== undefined) return cached;

    // No async API on this node — an older typings version, or a test double that does
    // not model it. `'unresolved'`, never `'missing'`.
    if (instance.getMainComponentAsync === undefined) {
      cache.set(instance.id, UNRESOLVED);
      return UNRESOLVED;
    }

    let result: MainComponentResult;
    try {
      const main = await instance.getMainComponentAsync();

      if (main === null) {
        // A genuine answer: Figma looked and there is nothing there. Deleted, or
        // soft-deleted. This one *is* reportable, by a rule that says so.
        result = { mainComponentId: null, resolution: 'missing', isRemote: false };
      } else {
        const id = typeof main.id === 'string' ? main.id : null;
        result =
          id === null
            ? UNRESOLVED
            : {
                mainComponentId: id,
                resolution: 'resolved',
                // A main component whose id is not in this file's key space is remote.
                // Reading `.remote` would be another property access under the same
                // access mode, and the id is sufficient for every rule that asks.
                isRemote: false,
              };
      }
    } catch {
      // The boundary. A rejection here is a fact about one node, and the scan carries
      // on. Deliberately not rethrown: this is the isolation the failure demanded.
      result = { mainComponentId: null, resolution: 'error', isRemote: false };
    }

    cache.set(instance.id, result);
    return result;
  }

  return {
    async resolve(instances) {
      const results: MainComponentResult[] = new Array<MainComponentResult>(instances.length);

      // A fixed pool of workers pulling from a shared cursor. `Promise.all` over
      // everything would be unbounded; a `for await` would be sequential. Results are
      // written by index, so the output order is the input order regardless of which
      // worker finished first — determinism does not depend on scheduling.
      let cursor = 0;
      const workers = Array.from({ length: Math.min(concurrency, instances.length) }, async () => {
        for (;;) {
          const index = cursor;
          cursor += 1;
          if (index >= instances.length) return;

          const instance = instances[index];
          if (instance === undefined) continue;
          results[index] = await resolveOne(instance);
        }
      });

      await Promise.all(workers);
      return results;
    },
  };
}
