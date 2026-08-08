/**
 * The shapes the walk and the scope resolver share.
 *
 * Extracted so `scope.ts` — the one module that touches the `figma` global — does
 * not import from `walk.ts`, and `walk.ts` does not import from `scope.ts`. A
 * cycle between them would compile, and then the walk would be untestable without
 * Figma, which is the property the whole layer is built to keep.
 */

export type { CollectableNode } from '../collectors/node';

/** A page as the walk needs it. Narrower than `PageNode`, so a test can supply one. */
export interface WalkablePage {
  readonly id: string;
  readonly name: string;
  readonly children: readonly import('../collectors/node').CollectableNode[];
}
