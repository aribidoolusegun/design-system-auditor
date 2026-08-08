/**
 * Resolving a {@link ScanScope} to a set of pages — `DATA_MODEL.md` §3.5.
 *
 * The only module in the engine that touches the real `figma` global, which is
 * why it is separate: the walk and the collectors are structurally typed and
 * testable without Figma, and confining the global to one small file is what
 * keeps that true.
 *
 * **No type assertions here, and that is the interesting part.** Figma's
 * `SceneNode` satisfies `CollectableNode` structurally, so the compiler checks the
 * real API against the shape the collector reads. If Figma renames or retypes a
 * property the collector uses, this file stops compiling — which is where that
 * failure belongs, rather than as an `undefined` in a snapshot.
 *
 * **`file` scope must load every page first.** Under
 * `documentAccess: "dynamic-page"` a page's `children` is unavailable until it is
 * loaded, and `figma.loadAllPagesAsync()` is the documented way. Skipping it does
 * not fail loudly — it fails as an empty page, which reads as a clean file.
 */

import type { ScanScope } from '../../types/index';
import type { WalkablePage } from './walk-types';

export interface ScopeResolution {
  readonly pages: readonly WalkablePage[];
  /** `true` when `loadAllPagesAsync` ran. Worth surfacing: it is the slow part. */
  readonly loadedAllPages: boolean;
}

export async function resolveScope(scope: ScanScope): Promise<ScopeResolution> {
  switch (scope.kind) {
    case 'selection': {
      // A selection is not a page, but the walk is page-shaped. Presenting it as a
      // synthetic page keeps one traversal rather than a second code path whose
      // parent-index arithmetic would have to be got right twice.
      const page = figma.currentPage;
      return {
        pages: [
          {
            id: page.id,
            name: page.name,
            children: page.selection,
          },
        ],
        loadedAllPages: false,
      };
    }

    case 'page': {
      const node = await figma.getNodeByIdAsync(scope.pageId);
      if (node?.type !== 'PAGE') {
        // A stale page ID — the page was deleted between the request and the scan.
        // Empty rather than throwing: the caller reports "nothing to scan", which
        // is true, instead of an error the user cannot act on.
        return { pages: [], loadedAllPages: false };
      }
      await node.loadAsync();
      return {
        pages: [
          {
            id: node.id,
            name: node.name,
            children: node.children,
          },
        ],
        loadedAllPages: false,
      };
    }

    case 'file': {
      await figma.loadAllPagesAsync();
      return {
        pages: figma.root.children.map((page) => ({
          id: page.id,
          name: page.name,
          children: page.children,
        })),
        loadedAllPages: true,
      };
    }
  }
}
