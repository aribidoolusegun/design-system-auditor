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
  /**
   * Fields whose binding is **not uniform across the node** — M9.
   *
   * A text field maps to an array of aliases, one per character range, and
   * {@link byField} records only the first. Before M9 a node bound on half its
   * characters was therefore indistinguishable from one bound throughout, and a
   * `DSA-VAR-005` reading `byField` alone would have called it satisfied.
   *
   * A field listed here is **unknown, not bound and not unbound**. No rule may
   * report it and no rule may treat it as clean; it leaves the denominator too,
   * because a slot nobody can inspect must not count as healthy.
   *
   * Optional so snapshots captured before M9 stay valid. Absent means "no field
   * was observed to be non-uniform", which is what those snapshots asserted.
   */
  readonly mixedFields?: readonly string[];
}

/**
 * What Figma itself infers for an unbound field — M9, decision D1.
 *
 * `node.inferredVariables` answers the question `DSA-VAR-*` asks, and answers it
 * with knowledge the plugin cannot reconstruct: the field's scope, the node's
 * effective mode, and **variables from subscribed libraries provided they are used
 * somewhere in the file**. That last clause is the only route to a remote candidate
 * that our own catalogue cannot reach, and it is why this is collected.
 *
 * **Evidence, not authority.** Figma returns nothing when two variables share a
 * value, so a rule depending on it exclusively would find *fewer* problems in a
 * *more* duplicated token set. Our deterministic ranking still decides those cases.
 *
 * Absent means the node was not asked or could not answer — never "nothing matches".
 */
export interface InferredVariablesSnapshot {
  /** Field name → the first inferred variable ID. */
  readonly byField: Readonly<Record<string, string>>;
  /** Positionally parallel to `node.fills`; `null` where nothing was inferred. */
  readonly fills?: readonly (string | null)[];
  /** Positionally parallel to `node.strokes`. */
  readonly strokes?: readonly (string | null)[];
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
  /**
   * Primary-axis alignment — M6, required by `DSA-SPC-001`.
   *
   * The rule excludes "`AUTO` / space-between" gaps, and this is the only place that
   * state is observable. `itemSpacing` is typed `number` in the Plugin API and never
   * reports `AUTO`; under `SPACE_BETWEEN` Figma distributes the children and the
   * stored `itemSpacing` becomes inert. Auditing it would report a value that has no
   * effect on the rendered frame.
   *
   * Optional so snapshots captured before M6 stay valid. Absent means "not known to
   * be space-between", which audits the gap — the same behaviour those snapshots
   * already had.
   */
  readonly primaryAxisAlign?: 'MIN' | 'CENTER' | 'MAX' | 'SPACE_BETWEEN';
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
  /**
   * Numeric weight — M9, `DSA-VAR-005`.
   *
   * **Not derivable from {@link fontStyle}.** `fontWeight` is a bindable `FLOAT`
   * field and the variable holding it stores `500`, not `"Medium"`; matching a
   * weight variable against the style string would compare a number to a word.
   * `null` for Figma's `mixed`, `undefined` on a snapshot taken before M9.
   */
  readonly fontWeight?: number | null;
  /** `true` when the node's properties vary across its characters. */
  readonly hasMixedStyling: boolean;
  /**
   * `true` when Figma reported `textStyleId` as `mixed` — M5.1 hardening.
   *
   * **A separate fact from {@link hasMixedStyling}, and not derivable from it.** That
   * flag watches font family and size; a node can carry two different text styles that
   * agree on both and differ only in letter spacing or case, and it can carry one style
   * on half its characters and none on the rest. In every such case Figma returns
   * `mixed` here while family and size read as single values.
   *
   * Without this, `StyleRefSnapshot.text` is `null` for *both* "no style anywhere" and
   * "styles on some ranges", and `DSA-TYP-001` reported the second as the first — a
   * plain falsehood on a node the user can see is partly styled. `RULES.md` scopes that
   * rule to "`TEXT` nodes with **no** `textStyleId`", which a mixed node is not.
   *
   * Optional so snapshots captured before M5.1 stay valid; read it as `=== true`.
   */
  readonly textStyleMixed?: boolean;
}

/** Component and instance relationships — `DSA-CMP-*`. */
/**
 * How a main-component lookup ended — production fix, 12 Aug 2026.
 *
 * **Five states, not two.** The failure that motivated this modelled resolution as
 * `mainComponentId: string | null`, which collapses "there is no main component" and
 * "we could not find out" into the same value. `DSA-CMP-001` reports *probable detached
 * instance*; if unknown reads as null, an unreadable component becomes evidence of a
 * design-system violation. It is not. **Unknown is not detached.**
 */
export type ComponentResolution =
  /** A main component came back. `mainComponentId` is populated. */
  | 'resolved'
  /** The API returned `null` — deleted, or soft-deleted. A real, reportable state. */
  | 'missing'
  /** No resolver was available for this scan. Never evidence of anything. */
  | 'unresolved'
  /** The API rejected. Recorded so a rule can decline rather than guess. */
  | 'error'
  /** Not an instance, so the question does not arise. */
  | 'not-applicable';

export interface ComponentSnapshot {
  /**
   * For an INSTANCE: the main component's ID.
   *
   * `null` whenever {@link mainComponentResolution} is anything but `'resolved'`. Read
   * the resolution before reading this — a `null` here carries no information on its
   * own, which is the entire point of the pair.
   */
  readonly mainComponentId: string | null;
  /** How the lookup ended. Always check this before trusting {@link mainComponentId}. */
  readonly mainComponentResolution: ComponentResolution;
  /**
   * For an INSTANCE: whether the main component lives in another file.
   *
   * Only meaningful when the resolution is `'resolved'`. `false` otherwise, which means
   * "not known to be remote" rather than "known to be local".
   */
  readonly isRemote: boolean;
  /**
   * For an INSTANCE: how many *component properties* it carries.
   *
   * **Not the override count, despite the history of this field.** It reads
   * `InstanceNode.componentProperties`, which is the set of intended, declared
   * properties — the very thing `DSA-CMP-003` is told to exclude. Kept because it is
   * a real fact about the instance; see {@link overriddenFieldCount} for the one that
   * rule actually needs.
   */
  readonly overrideCount: number;
  /**
   * For an INSTANCE: qualifying overridden fields — M8, `DSA-CMP-003`.
   *
   * Counted from `InstanceNode.overrides`, which is "all of the fields directly
   * overridden on this instance". Two classes are excluded, exactly as `RULES.md`
   * specifies: `characters` (text content, which is what instances are *for*) and
   * `componentProperties` (the intended, declared knobs).
   *
   * **Fields, not nodes** — locked 16 August 2026. Several qualifying fields on one
   * descendant count individually.
   *
   * A count rather than the array: no rule reads *which* fields, and a heavily
   * overridden instance would otherwise put unbounded data in the snapshot.
   *
   * Absent means unknown — never zero, so a rule cannot read "unreadable" as "clean".
   */
  readonly overriddenFieldCount?: number;
  /**
   * For a COMPONENT or COMPONENT_SET: how many component properties it exposes — M8,
   * `DSA-CMP-006`.
   *
   * **Absent means unknown.** `componentPropertyDefinitions` throws when read on a
   * variant rather than on its parent set, so the collector reads it defensively. A
   * component we could not ask is never reported as having none — the `mainComponent`
   * lesson, applied before it costs a scan rather than after.
   */
  readonly exposedPropertyCount?: number;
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

/**
 * Absolute bounds on the page, excluding rendered effects like shadows and strokes.
 *
 * Absolute rather than relative: `IGNORE_HEURISTICS.md` §9.3 compares a node's box
 * against a clipping *ancestor's* box, and relative coordinates would have to be
 * composed through every frame between them — arithmetic the collector has no
 * business doing and would get wrong under rotation.
 */
export interface BoundingBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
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

  /**
   * **Optional, added at M2.3.** Absent for a node type that has no bounds, and
   * `null` when Figma cannot compute one.
   *
   * Optional rather than required so a snapshot produced before this field existed
   * still satisfies the type — and so a consumer must decide what to do when it is
   * missing rather than reading a fabricated zero. `IGNORE_HEURISTICS.md` §9.3
   * treats an absent box as "cannot tell", which is honest, where a default of
   * `{0,0,0,0}` would place every node at the origin and clip half a file.
   */
  readonly absoluteBoundingBox?: BoundingBox | null;
  /**
   * Whether the node renders at least one effect — M7, required by `DSA-LAY-004`.
   *
   * The rule excludes a wrapper that carries "no fill, no stroke, **no effects**", and
   * without this a frame whose entire purpose is a drop shadow would be reported as
   * redundant — the one case where the wrapper is load-bearing.
   *
   * **A boolean rather than the effects array.** No rule reads an effect's type,
   * colour or radius, and copying the structure would be memory spent on nothing.
   *
   * **Absent means unknown, not "none".** It is set whenever the node exposed an
   * `effects` array and omitted otherwise, so `DSA-LAY-004` requires an explicit
   * `false`. A node we could not read effects for is never called redundant.
   */
  readonly hasVisibleEffects?: boolean;
  /**
   * A hash of the node's vector geometry — M8 hardening, `DSA-CMP-002`.
   *
   * **The artwork is the only thing that distinguishes two icons.** A real Community
   * file reported `Icons/Mono/Search` and `Icons/Email` as duplicates because they are
   * structurally identical wrappers: one vector child each, same fill, same 24×24 box.
   * Everything the snapshot carried about them was equal, because the one field that
   * differed — the path data — was not carried at all.
   *
   * A hash rather than the paths: an icon's `data` string runs to hundreds of
   * characters, and `DATA_MODEL.md` §9 names snapshot memory as the main risk on a
   * large file. A hash is the §9 case for a derived value — expensive at the Figma
   * boundary, cheap once extracted.
   *
   * Absent on nodes with no vector geometry, and absent means unknown. Two components
   * whose artwork we cannot read are never called duplicates on structure alone.
   */
  readonly geometryHash?: string;
  /**
   * `ABSOLUTE` when the node is taken out of its parent's Auto Layout flow — M7.
   *
   * `DSA-LAY-003` compares a frame's fixed size against the bounds of its *content*,
   * and an absolutely-positioned child is not content the layout sizes itself around.
   * Counting one would make a correctly hugging frame look wrong.
   *
   * Optional: Figma only exposes it on children of Auto Layout frames.
   */
  readonly layoutPositioning?: 'AUTO' | 'ABSOLUTE';
  /**
   * How the node sizes itself on each axis — M7 field-verification fix.
   *
   * **`'FILL'` is why this exists.** A filling child stretches to its parent's inner
   * box by definition, so `content + padding === parentSize` holds *always* and says
   * nothing about whether anyone sized the parent by hand. Without this,
   * `DSA-LAY-003` fired on every fixed-size Auto Layout frame with a filling child —
   * the dominant pattern in a design system, and a case where its advice ("set it to
   * hug") would collapse the frame to the child's intrinsic width and change the
   * design.
   *
   * A filling child also makes the frame's hug size **indeterminate**: the child's
   * intrinsic minimum is not observable, so the axis cannot be judged at all.
   *
   * Optional — Figma exposes these only on Auto Layout frames, their children and
   * text nodes. Absent means unknown, and unknown is never a violation.
   */
  readonly layoutSizingHorizontal?: 'FIXED' | 'HUG' | 'FILL';
  readonly layoutSizingVertical?: 'FIXED' | 'HUG' | 'FILL';

  /**
   * **Optional, added at M2.3.** Whether this frame clips its children.
   *
   * Absent on any node type that cannot clip, which is most of them. `undefined`
   * and `false` are deliberately different: the first means "not a clipping
   * container", the second means "a container that does not clip", and §9.3's
   * ancestor walk needs to distinguish them.
   */
  readonly clipsContent?: boolean;

  readonly fills: readonly PaintSnapshot[];
  readonly strokes: readonly PaintSnapshot[];
  readonly strokeWeights: StrokeSnapshot | null;
  readonly corners: CornerSnapshot | null;
  readonly styles: StyleRefSnapshot;
  readonly boundVariables: BoundVariablesSnapshot;
  /** **Optional, M9.** Absent means not asked — never "nothing matches". */
  readonly inferredVariables?: InferredVariablesSnapshot;
  /**
   * Collection ID → the mode this node actually resolves in — M9, decision D4.
   *
   * Modes are inherited from ancestors, so this is `resolvedVariableModes` rather
   * than the node's own explicit setting. It is what makes "does this variable hold
   * this value **for this node**" answerable; without it the only available question
   * is "in some mode somewhere", which can recommend a token that renders differently
   * from the colour it replaces.
   *
   * Omitted when empty, which is the common case, so the cost on a file with no
   * mode overrides is zero.
   */
  readonly resolvedVariableModes?: Readonly<Record<string, string>>;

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

/**
 * A text style's resolved definition — M5.1.
 *
 * `DSA-TYP-002` compares two styles' *properties* because "name is ignored — the point
 * is that different names hide identical definitions", and `DSA-TYP-006` matches a raw
 * text node against them. Neither is possible from a style's id and name alone, which
 * is all the snapshot carried before.
 *
 * **Units are kept, never flattened to numbers.** `24px` and `150%` are different line
 * heights that happen to share no numeric relationship, and a comparison that dropped
 * the unit would call them equal roughly at random.
 */
export interface TextStyleSnapshot {
  readonly fontFamily: string;
  readonly fontStyle: string;
  readonly fontSize: number;
  readonly lineHeight: { readonly value: number | null; readonly unit: string };
  readonly letterSpacing: { readonly value: number; readonly unit: string };
  readonly textCase: string;
  readonly textDecoration: string;
  readonly paragraphSpacing: number;
  readonly paragraphIndent: number;
}

export interface StyleSnapshot {
  readonly id: string;
  readonly name: string;
  readonly type: 'paint' | 'text' | 'effect' | 'grid';
  readonly isRemote: boolean;
  /** Resolved paints, for a paint style. Lets the colour rules match without a second lookup. */
  readonly paints?: readonly PaintSnapshot[];
  /**
   * Whether the style's own paints are variable-bound — M9.
   *
   * Positionally parallel to {@link paints}. A node wearing a paint style did not
   * choose that colour, so `DSA-VAR-001` must not tell the node's owner to bind it;
   * the binding belongs on the style. This is what lets the rule tell "the style is
   * already bound" from "the style hardcodes a colour" instead of guessing.
   */
  readonly paintBoundVariableIds?: readonly (string | null)[];
  /**
   * Resolved typography, for a text style. Absent on any other style type.
   *
   * Optional so every snapshot written before M5.1 stays a valid `FileSnapshot`; a rule
   * that needs it checks rather than assumes.
   */
  readonly text?: TextStyleSnapshot;
}

/**
 * An alias, tagged so it cannot be confused with a value — M9.
 *
 * Before M9 an alias was stored as the bare target ID, which is a `string`. A
 * `STRING` variable holding the literal text `VariableID:1:2` was then byte-identical
 * to one aliasing that variable, and resolution would have followed a font name into
 * the graph. Tagging costs one key and removes the ambiguity entirely.
 */
export interface VariableAliasSnapshot {
  readonly alias: string;
}

export type VariableValueSnapshot =
  RgbaSnapshot | number | string | boolean | VariableAliasSnapshot;

export const isVariableAlias = (value: VariableValueSnapshot): value is VariableAliasSnapshot =>
  typeof value === 'object' && 'alias' in value;

export interface VariableSnapshot {
  readonly id: string;
  readonly name: string;
  readonly collectionId: string;
  readonly resolvedType: 'BOOLEAN' | 'COLOR' | 'FLOAT' | 'STRING';
  readonly isRemote: boolean;
  /**
   * Value per mode ID. Colours are {@link RgbaSnapshot}; floats and strings are
   * primitives; aliases are {@link VariableAliasSnapshot} and are **not resolved
   * here**. A chain can be arbitrarily long and can cycle, and graph-walking
   * belongs in the analyser, where cycle detection lives.
   */
  readonly valuesByMode: Readonly<Record<string, VariableValueSnapshot>>;
  /**
   * Where Figma permits this variable to be used — M9, decision D3.
   *
   * The only non-name-based statement of a token's semantic purpose. Without it a
   * `FLOAT` holding `8` is equally a gap token and a radius token, and `DSA-VAR-003`
   * would recommend `radius/sm` for an Auto Layout gap on numeric equality alone.
   *
   * **Absent is unknown, and unknown disqualifies.** A scope-gated rule may not
   * name a candidate whose purpose it cannot establish; the slot is recorded as
   * unknown rather than clean. `undefined` on any snapshot taken before M9.
   */
  readonly scopes?: readonly string[];
}

export interface VariableCollectionSnapshot {
  readonly id: string;
  readonly name: string;
  readonly isRemote: boolean;
  readonly modeIds: readonly string[];
  readonly defaultModeId: string;
  /**
   * Mode ID → human name — M9.
   *
   * `COLOUR_SIMILARITY.md` §8.3 requires the recommendation to read *"matches its
   * Light value"*, and a mode ID is `1:2`. Detection never depends on this; the
   * sentence a user reads does.
   */
  readonly modeNames?: Readonly<Record<string, string>>;
}

/**
 * How complete the variable catalogue is — M9, decision D2.
 *
 * **The point of this record is to stop a rule overclaiming.** "No variable matches"
 * is only ever true of what was observable, and a team whose tokens live in a library
 * this file has not yet used would otherwise be told to create tokens they already
 * have. `DSA-VAR-002` reads this and words itself accordingly.
 */
export interface VariableCoverageSnapshot {
  /** Distinct variable IDs referenced by a binding or an inference. */
  readonly referencedIds: number;
  /** Of those, how many were absent from the local catalogue. */
  readonly referencedRemoteIds: number;
  /** How many of those resolved by ID. */
  readonly resolvedRemote: number;
  /**
   * References that resolved to nothing, or were dropped at the ceiling.
   *
   * Non-zero means some binding in this file points at a variable we could not read,
   * so an alias chain through it is unknown rather than broken.
   */
  readonly unresolvedRemote: number;
  /**
   * `true` when this file is known to consume variables it does not own.
   *
   * Never `false` as a claim that no library exists — only that none was **observed**.
   * The distinction is the whole reason this field is named for evidence rather than
   * for absence.
   */
  readonly usesRemoteVariables: boolean;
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

  /**
   * Remote variables **reachable because this file already uses them** — M9, D2.
   *
   * `getLocalVariablesAsync()` returns local variables only, and the library catalogue
   * (`teamLibrary.getVariablesInLibraryCollectionAsync`) carries no values at all —
   * only name, key and type. Values would require `importVariableByKeyAsync`, which
   * subscribes the variable **into the user's file**. Auditing must not write to the
   * document, so that route is closed.
   *
   * What remains is every remote variable already bound or inferred somewhere here,
   * resolved by ID. That is a real and useful catalogue, and it is strictly smaller
   * than "every token the team has". {@link variableCoverage} records the difference.
   */
  readonly remoteVariables?: readonly VariableSnapshot[];
  /** Collections owning {@link remoteVariables}, fetched the same way. */
  readonly remoteVariableCollections?: readonly VariableCollectionSnapshot[];
  /** What the catalogue could and could not see. Absent on pre-M9 snapshots. */
  readonly variableCoverage?: VariableCoverageSnapshot;

  /**
   * The node designated as the file's thumbnail, or `null` for the default.
   * **Optional, added at M2.3.**
   *
   * **On `FileSnapshot`, not `PageSnapshot`, and that is a correction.**
   * `IGNORE_HEURISTICS.md` §9.4 describes "the page's designated thumbnail", but
   * Figma has no per-page thumbnail: `figma.getFileThumbnailNodeAsync()` returns a
   * single node for the whole file. Modelling it per page would have invented a
   * concept the platform does not have, and every page but one would carry `null`
   * forever. §9.4 amended.
   *
   * `undefined` means the scan did not read it; `null` means it was read and the
   * file uses the default thumbnail. §9.4 must not exempt anything in the first
   * case, and has nothing to exempt in the second.
   */
  readonly thumbnailNodeId?: string | null;
}
