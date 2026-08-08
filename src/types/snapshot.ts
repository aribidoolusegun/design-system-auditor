/**
 * The snapshot the traversal produces and analysers consume — `DATA_MODEL.md` §9.
 *
 * **Why this lives in `types/` and not `main/`.** `analysis/` reads it, and the
 * lint boundary forbids `analysis/` importing from `main/` — that is the
 * constraint the whole testability claim rests on. The model is shared
 * vocabulary; only the code that *fills* it is impure.
 *
 * Four principles from §9, and each one is load-bearing:
 *
 * **Plain and serialisable.** No Figma node references, no lazy getters, no
 * class instances. The snapshot may cross the bridge and must survive structured
 * clone.
 *
 * **A flat array plus a parent index, not a tree.** Analysers overwhelmingly want
 * filtered iteration — "every text node", "every frame with no Auto Layout" — and
 * a flat array with indices is faster and far simpler to test than recursive
 * descent. Ancestry is still available, and cheaply, via {@link FileSnapshot.parentIndex}.
 *
 * **Only properties some analyser needs.** Snapshotting everything is the main
 * memory risk on a large file. Each field below exists because a rule in
 * `RULES.md` reads it; anything speculative was left out.
 *
 * **Derived values are pre-computed** where they are expensive at the Figma
 * boundary and cheap once extracted — resolved paints, the decomposed bound
 * variable keys from `DATA_MODEL.md` §9.1.
 */

import type { RuleCategory } from './rules';
import type { ScanScope } from './scope';

/** Bumped on any shape change. Snapshots are not persisted, but they cross the bridge. */
export const SNAPSHOT_SCHEMA_VERSION = 1;

/** Index into {@link FileSnapshot.nodes}. */
export type NodeIndex = number;

/** Index into {@link FileSnapshot.pages}. */
export type PageIndex = number;

/** A node with no parent inside the scanned scope. */
export const NO_PARENT = -1;

// ── Colour ──────────────────────────────────────────────────────────────────

/**
 * A colour as Figma reports it: components in 0–1, alpha separate.
 *
 * Deliberately **not** normalised to a hex string here. Normalisation is owned by
 * a single implementation in `utils/colour` — `DATA_MODEL.md` §2 — and doing it in
 * the collector would put the canonical form in two places. The collector's job
 * is to extract losslessly; deciding that `#FF0000` and `rgb(255,0,0)` are one
 * value is the analyser's.
 */
export interface RgbaSnapshot {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

export type PaintKind = 'solid' | 'gradient' | 'image' | 'video' | 'pattern' | 'unknown';

/**
 * One paint from a `fills` or `strokes` array.
 *
 * Gradients, images and video are recorded by kind only. `SPEC.md` excludes them
 * from the colour rules, so extracting their stops would be memory spent on
 * something nothing reads — and §9 is explicit that this is the main risk.
 */
export interface PaintSnapshot {
  readonly kind: PaintKind;
  readonly visible: boolean;
  readonly opacity: number;
  /** Present for `solid` only. */
  readonly colour?: RgbaSnapshot;
  /** Variable ID bound to this paint's colour, if any. */
  readonly boundVariableId?: string;
}

// ── Bound variables ─────────────────────────────────────────────────────────

/**
 * Variable bindings, keyed exactly as the runtime records them.
 *
 * **This is where `DATA_MODEL.md` §9.1 bites.** Writing `cornerRadius` produces
 * four corner keys and writing `strokeWeight` produces four edge keys — the
 * aggregate key is never populated. So the collector records what it finds rather
 * than what was written, and the two aggregate flags below exist so an analyser can ask
 * the question it actually cares about without re-deriving the mapping.
 */
export interface BoundVariablesSnapshot {
  /** Every key present on `node.boundVariables`, mapped to its variable ID. */
  readonly byField: Readonly<Record<string, string>>;
  /**
   * `true` when **every** constituent of an aggregate is bound.
   *
   * Partial binding — three corners bound, one hardcoded — is a real and
   * reportable state, so this is deliberately not "any". An analyser wanting
   * "any" reads {@link byField} directly.
   */
  readonly cornerRadiusFullyBound: boolean;
  readonly strokeWeightFullyBound: boolean;
}

// ── Per-node payloads ───────────────────────────────────────────────────────

/** Auto Layout. Absent when `layoutMode` is `NONE` — `DSA-LAY-*`, `DSA-SPC-*`. */
export interface AutoLayoutSnapshot {
  readonly mode: 'HORIZONTAL' | 'VERTICAL' | 'GRID';
  readonly wrap: boolean;
  readonly itemSpacing: number;
  /** Only meaningful when wrapped. */
  readonly counterAxisSpacing: number | null;
  readonly paddingTop: number;
  readonly paddingRight: number;
  readonly paddingBottom: number;
  readonly paddingLeft: number;
  readonly primaryAxisSizing: 'FIXED' | 'AUTO';
  readonly counterAxisSizing: 'FIXED' | 'AUTO';
}

/** Corner radii. `null` for a node type that has none. */
export interface CornerSnapshot {
  /** `null` when the four corners differ — Figma reports `mixed`. */
  readonly uniform: number | null;
  readonly topLeft: number;
  readonly topRight: number;
  readonly bottomRight: number;
  readonly bottomLeft: number;
}

/** Stroke weights. `uniform` is `null` when the four sides differ. */
export interface StrokeSnapshot {
  readonly uniform: number | null;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

/** Text properties — `DSA-TYP-*`. */
export interface TextSnapshot {
  /**
   * Character **count**, not the characters.
   *
   * No rule reads the content, and copy is the single largest thing a snapshot
   * could carry — a text-heavy file would multiply memory for nothing. The count
   * is enough for the empty-text and placeholder heuristics.
   */
  readonly length: number;
  /** `null` when the node mixes fonts, which Figma reports as `mixed`. */
  readonly fontFamily: string | null;
  readonly fontStyle: string | null;
  readonly fontSize: number | null;
  readonly lineHeight: { readonly value: number; readonly unit: string } | null;
  readonly letterSpacing: { readonly value: number; readonly unit: string } | null;
  readonly textAlignHorizontal: string;
  readonly textCase: string | null;
  readonly textDecoration: string | null;
  readonly paragraphSpacing: number;
  readonly paragraphIndent: number;
  /** `true` when the node's properties vary across its characters. */
  readonly hasMixedStyling: boolean;
}

/** Component and instance relationships — `DSA-CMP-*`. */
export interface ComponentSnapshot {
  /** For an INSTANCE: the main component's ID, or `null` if it could not be read. */
  readonly mainComponentId: string | null;
  /** For an INSTANCE: whether the main component lives in another file. */
  readonly isRemote: boolean;
  /** For an INSTANCE: how many properties differ from the main component. */
  readonly overrideCount: number;
  /** For a COMPONENT: whether it belongs to a variant set. */
  readonly isVariant: boolean;
  /** For a COMPONENT or COMPONENT_SET: whether a description is set. */
  readonly hasDescription: boolean;
}

/** Style references. An empty string is Figma's "unset"; normalised to `null`. */
export interface StyleRefSnapshot {
  readonly fill: string | null;
  readonly stroke: string | null;
  readonly text: string | null;
  readonly effect: string | null;
  readonly grid: string | null;
}

// ── The node ────────────────────────────────────────────────────────────────

export interface NodeSnapshot {
  readonly id: string;
  readonly name: string;
  /** Figma's `NodeType` as a string — `analysis/` must not import Figma types. */
  readonly type: string;
  readonly pageIndex: PageIndex;
  /** Depth below the page. A page's direct child is 0. */
  readonly depth: number;

  readonly visible: boolean;
  /** `true` when this node or any ancestor is hidden — the exclusion pipeline reads this. */
  readonly effectivelyHidden: boolean;
  readonly locked: boolean;
  readonly opacity: number;
  /** Product of this node's opacity and every ancestor's. `DSA-*` transparency guards. */
  readonly effectiveOpacity: number;

  readonly width: number;
  readonly height: number;

  readonly fills: readonly PaintSnapshot[];
  readonly strokes: readonly PaintSnapshot[];
  readonly strokeWeights: StrokeSnapshot | null;
  readonly corners: CornerSnapshot | null;
  readonly styles: StyleRefSnapshot;
  readonly boundVariables: BoundVariablesSnapshot;

  readonly autoLayout: AutoLayoutSnapshot | null;
  readonly text: TextSnapshot | null;
  readonly component: ComponentSnapshot | null;

  /** `true` when this node is inside an INSTANCE subtree. Stage 5 of §5 reads it. */
  readonly insideInstance: boolean;
  /** Number of direct children. Cheap here, and several heuristics need it. */
  readonly childCount: number;
}

// ── Document-level catalogues ───────────────────────────────────────────────

export interface PageSnapshot {
  readonly id: string;
  readonly name: string;
  /** How many nodes from this page are in {@link FileSnapshot.nodes}. */
  readonly nodeCount: number;
}

export interface StyleSnapshot {
  readonly id: string;
  readonly name: string;
  readonly type: 'paint' | 'text' | 'effect' | 'grid';
  readonly isRemote: boolean;
  /** Resolved paints, for a paint style. Lets the colour rules match without a second lookup. */
  readonly paints?: readonly PaintSnapshot[];
}

export interface VariableSnapshot {
  readonly id: string;
  readonly name: string;
  readonly collectionId: string;
  readonly resolvedType: 'BOOLEAN' | 'COLOR' | 'FLOAT' | 'STRING';
  readonly isRemote: boolean;
  /**
   * Value per mode ID. Colours are {@link RgbaSnapshot}; floats and strings are
   * primitives; aliases are recorded as the target variable's ID.
   */
  readonly valuesByMode: Readonly<Record<string, RgbaSnapshot | number | string | boolean>>;
}

export interface VariableCollectionSnapshot {
  readonly id: string;
  readonly name: string;
  readonly isRemote: boolean;
  readonly modeIds: readonly string[];
  readonly defaultModeId: string;
}

// ── Statistics and the snapshot itself ──────────────────────────────────────

export interface SnapshotStats {
  readonly nodesVisited: number;
  readonly pagesScanned: number;
  readonly durationMs: number;
  /**
   * `true` when a safety ceiling stopped the walk early.
   *
   * Honesty about limits: a partial snapshot presented as complete produces a
   * score that looks like a clean bill of health, which is the worst failure
   * available to an audit tool. Whatever consumes this must surface it.
   */
  readonly truncated: boolean;
  /** Why it stopped, when it did. */
  readonly truncatedReason: 'max-nodes' | 'timeout' | 'cancelled' | null;
  /** Nodes the eligibility predicate rejected, and so are absent from `nodes`. */
  readonly excludedCount: number;
}

/**
 * Category denominators.
 *
 * Carried on the snapshot rather than recomputed, because `DATA_MODEL.md` §7
 * requires scoring to be re-runnable *without* the snapshot — and the
 * denominators have to come from somewhere.
 *
 * Populated by the exclusion pipeline at M2.2, which owns per-category
 * exemption. Until then every category counts every collected node, which is
 * correct for a run with no exclusions.
 */
export type EligibleNodeCounts = Readonly<Record<RuleCategory, number>>;

export interface FileSnapshot {
  readonly schemaVersion: number;
  /** ISO 8601. */
  readonly capturedAt: string;
  readonly scope: ScanScope;
  readonly fileName: string;

  readonly stats: SnapshotStats;
  readonly eligibleNodes: EligibleNodeCounts;

  readonly pages: readonly PageSnapshot[];
  /** Flat, in traversal order. §9. */
  readonly nodes: readonly NodeSnapshot[];
  /**
   * Parallel to {@link nodes}. `parentIndex[i]` is the index of node `i`'s parent,
   * or {@link NO_PARENT} for a node whose parent is a page.
   *
   * Traversal order guarantees `parentIndex[i] < i`, so ancestry walks terminate
   * without a visited set.
   */
  readonly parentIndex: readonly NodeIndex[];

  readonly localStyles: readonly StyleSnapshot[];
  readonly localVariables: readonly VariableSnapshot[];
  readonly variableCollections: readonly VariableCollectionSnapshot[];
}
