/**
 * The exclusion pipeline — `ARCHITECTURE.md` §5, `IGNORE_HEURISTICS.md`.
 *
 * Pure: a `FileSnapshot` and `ProjectSettings` in, an {@link EligibilityReport}
 * out. No Figma, no traversal, no rules.
 *
 * **Two consequences of being pure and separate, both wanted.**
 *
 * Eligibility is **re-runnable without re-scanning**. Toggling
 * `exclusions.ignoreLockedLayers` recomputes denominators in one pass over an
 * array we already hold, rather than costing a full traversal of the file. The
 * same argument `DATA_MODEL.md` §7 makes for scoring applies here, and `SETTINGS.md`
 * actively encourages users to adjust these.
 *
 * The **cost** is that the snapshot holds nodes that will be excluded, so memory is
 * higher than the during-traversal design. `ARCHITECTURE.md` §6.4 leaves the memory
 * decision to M2 after measurement; if it proves tight, stages 3–6 move into the
 * walk's existing `eligibility` hook as an optimisation while this stays
 * authoritative for the per-category mask.
 *
 * **Stage 8 is not here and must never be.** Rule guards — `DSA-COL-003`'s library
 * check, `DSA-SPC-003`'s pill exclusion — are semantic and live inside their rules.
 * Conflating them with eligibility is how numerator and denominator quietly stop
 * describing the same population, which would invalidate every score in the product.
 */

import {
  ALL_CATEGORIES,
  NO_PARENT,
  ARTWORK_MASKS,
  FULLY_ELIGIBLE,
  FULLY_EXEMPT,
  type ExclusionReasonCode,
  type BoundingBox,
  type ExemptionMask,
  type EligibilityReport,
  type FileSnapshot,
  type NodeEligibility,
  type NodeSnapshot,
  type ProjectSettings,
  type RuleCategory,
} from '../../types/index';
import { compilePatterns, matchesAny } from '../../utils/pattern';
import { classify, type ClassifierSettings } from './classify';
import { computeSubtreeAggregates, type SubtreeAggregates } from './subtree';
import { countBindableSlots } from '../variable/slots';

/** §9.1 — a node with no area renders nothing. Certain, cheap, uncontroversial. */
function isZeroArea(node: NodeSnapshot): boolean {
  return node.width < 0.5 || node.height < 0.5;
}

/**
 * §9.2 — fully transparent.
 *
 * Called out separately because **`ignoreHiddenLayers` does not catch it.** A node
 * with `visible: true` and `opacity: 0` is common — prototypes, animation-ready
 * components — and every rule would otherwise treat it as live UI.
 */
function isTransparent(node: NodeSnapshot): boolean {
  if (node.effectiveOpacity === 0) return true;

  const paints = [...node.fills, ...node.strokes];
  if (paints.length === 0) return false;
  return paints.every((paint) => !paint.visible || paint.opacity === 0);
}

/**
 * §10 — the guard rails that override every heuristic.
 *
 * **Participation in the system is evidence of belonging to it.** Without this, a
 * file could improve its score by tokenising its icons — the exact behaviour the
 * score exists to reward, inverted into a way to leave the denominator.
 */
function participatesInSystem(node: NodeSnapshot): boolean {
  if (Object.keys(node.boundVariables.byField).length > 0) return true;
  // A field bound on some ranges is still the file participating in its own system —
  // M9. Without this line the collector's new precision would quietly withdraw an
  // exemption that had been granted since M2.2.
  if ((node.boundVariables.mixedFields ?? []).length > 0) return true;
  if (node.fills.some((paint) => paint.boundVariableId !== undefined)) return true;
  if (node.strokes.some((paint) => paint.boundVariableId !== undefined)) return true;

  const styles = node.styles;
  return (
    styles.fill !== null ||
    styles.stroke !== null ||
    styles.text !== null ||
    styles.effect !== null ||
    styles.grid !== null
  );
}

/** §10 — auditing the library is the entire point; only instances may be exempted. */
function isComponentDefinition(node: NodeSnapshot): boolean {
  return node.type === 'COMPONENT' || node.type === 'COMPONENT_SET';
}

/** Do two absolute boxes share any area? Touching edges do not count as overlap. */
function overlaps(a: BoundingBox, b: BoundingBox): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

/**
 * §9.3 — clipped out.
 *
 * Common in real files: carousel slides parked off-stage, states pushed out of view
 * rather than hidden, content left outside a frame's bounds. None of it renders.
 *
 * **An absent bounding box means "cannot tell", never "outside".** A node with no
 * readable box is left eligible. Treating a missing fact as a positive finding is
 * how a tool excludes half a file and reports it as clean.
 *
 * The ancestor walk is capped at **12 levels** per §9.3: beyond that the cost of
 * the check exceeds its value, and the node is treated as visible.
 */
const CLIP_ANCESTOR_LIMIT = 12;

function isClippedOut(snapshot: FileSnapshot, index: number): boolean {
  const box = snapshot.nodes[index]?.absoluteBoundingBox;
  if (box === undefined || box === null) return false;

  let parent = snapshot.parentIndex[index];

  for (let level = 0; level < CLIP_ANCESTOR_LIMIT; level += 1) {
    if (parent === undefined || parent === NO_PARENT) return false;

    const ancestor = snapshot.nodes[parent];
    if (ancestor === undefined) return false;

    if (ancestor.clipsContent === true) {
      const clip = ancestor.absoluteBoundingBox;
      // The clipper's own box is unreadable, so containment is undecidable. Only
      // the *nearest* clipping ancestor governs, so this is the answer, not a
      // reason to keep looking further up.
      if (clip === undefined || clip === null) return false;
      return !overlaps(box, clip);
    }

    parent = snapshot.parentIndex[parent];
  }

  return false;
}

/**
 * §9.4 — the cover frame and everything inside it.
 *
 * §9.4 names the thumbnail node. The subtree is exempted too, which is an
 * interpretation and worth stating: a cover frame's contents are the same marketing
 * artwork as the frame, and exempting the frame while auditing its two hundred
 * children would report exactly the findings §9.4 exists to suppress.
 *
 * The `undefined`/`null` early-out is a cost guard, not a correctness one: no node id
 * equals either value, so the loop below would return an empty set anyway. It exists
 * so that the common case — a file with no cover frame — does not pay for a pass over
 * 250,000 nodes. The distinction it documents still matters (`undefined` means never
 * collected, `null` means collected and defaulted) and neither exempts anything.
 */
function coverFrameSubtree(snapshot: FileSnapshot): ReadonlySet<number> {
  const thumbnailId = snapshot.thumbnailNodeId;
  if (thumbnailId === undefined || thumbnailId === null) return new Set<number>();

  const inSubtree = new Set<number>();

  // Forwards, because `parentIndex[i] < i` means a parent's membership is always
  // settled before its children are reached.
  for (const [index, node] of snapshot.nodes.entries()) {
    if (node.id === thumbnailId) {
      inSubtree.add(index);
      continue;
    }
    const parent = snapshot.parentIndex[index];
    if (parent !== undefined && parent !== NO_PARENT && inSubtree.has(parent)) {
      inSubtree.add(index);
    }
  }

  return inSubtree;
}

/**
 * §9.5 — loose canvas content. Off by default.
 *
 * A page whose top level mixes frames with bare nodes: the bare ones are usually
 * scratch work. **Default `false`** because the failure mode is bad — some teams
 * legitimately work directly on the canvas, and for them this would silently
 * exclude the whole file.
 */
const FRAME_LIKE = new Set(['FRAME', 'COMPONENT', 'COMPONENT_SET', 'SECTION']);

function pagesWithFrames(snapshot: FileSnapshot): ReadonlySet<number> {
  const withFrames = new Set<number>();
  for (const node of snapshot.nodes) {
    if (node.depth === 0 && FRAME_LIKE.has(node.type)) withFrames.add(node.pageIndex);
  }
  return withFrames;
}

function intersect(a: ExemptionMask, b: ExemptionMask): ExemptionMask {
  const merged: Record<RuleCategory, boolean> = { ...FULLY_ELIGIBLE };
  for (const category of ALL_CATEGORIES) merged[category] = a[category] && b[category];
  return merged;
}

export interface PipelineOptions {
  /**
   * `true` when the scan scope is `selection`.
   *
   * §10: if a user selects an icon and scans the selection, they expect findings.
   * Explicit intent beats inference, always.
   */
  readonly isSelectionScope?: boolean;
}

export function runExclusionPipeline(
  snapshot: FileSnapshot,
  settings: ProjectSettings,
  options: PipelineOptions = {},
): EligibilityReport {
  const exclusions = settings.exclusions;
  const heuristics = exclusions.heuristics;

  const classifier: ClassifierSettings = {
    iconMaxSize: heuristics.iconMaxSize,
    iconNamePatterns: compilePatterns(heuristics.iconNamePatterns),
    illustrationNamePatterns: compilePatterns(heuristics.illustrationNamePatterns),
    logoNamePatterns: compilePatterns(heuristics.logoNamePatterns),
  };

  const ignoredNames = compilePatterns(exclusions.ignoredNamePatterns);
  const forceInclude = compilePatterns(heuristics.forceIncludePatterns);

  const subtree: SubtreeAggregates = computeSubtreeAggregates(snapshot);
  const framedPages = exclusions.excludeLooseCanvasContent
    ? pagesWithFrames(snapshot)
    : new Set<number>();
  const coverFrame = exclusions.excludeCoverFrame ? coverFrameSubtree(snapshot) : new Set<number>();

  const nodes: NodeEligibility[] = [];
  const counts: Record<RuleCategory, number> = {
    colour: 0,
    typography: 0,
    layout: 0,
    spacing: 0,
    component: 0,
    variable: 0,
  };
  const byReason: Partial<Record<ExclusionReasonCode, number>> = {};

  const note = (reason: ExclusionReasonCode): void => {
    byReason[reason] = (byReason[reason] ?? 0) + 1;
  };

  for (const [index, node] of snapshot.nodes.entries()) {
    const reasons: ExclusionReasonCode[] = [];

    // §10, evaluated first so the overrides are known before anything is decided.
    // `forceIncludePatterns` is the user's own instruction and wins outright.
    const forced = matchesAny(node.name, forceInclude);

    // Which override applied, not merely that one did. §12 requires a user be able
    // to see *why* a heuristic did not fire, and "protected" alone does not say.
    const override: ExclusionReasonCode | null = isComponentDefinition(node)
      ? 'component-definition'
      : options.isSelectionScope === true && node.depth === 0
        ? 'explicit-selection'
        : participatesInSystem(node)
          ? 'participates-in-system'
          : null;

    if (forced) reasons.push('force-included');

    // ── Stages 3–6: whole-node exclusions ────────────────────────────────────
    // Never overridden by §10. A hidden layer is hidden whatever else is true of
    // it, and a user who asked not to scan hidden layers has been explicit.
    let excluded: ExclusionReasonCode | null = null;

    if (!forced) {
      if (exclusions.ignoreHiddenLayers && node.effectivelyHidden) {
        // §4.1: hidden *inside a component* is usually a real variant rather than
        // dead weight, so it survives when scanHiddenInsideComponents is on.
        const spared = exclusions.scanHiddenInsideComponents && node.insideInstance;
        if (!spared) excluded = 'hidden';
      }
      if (excluded === null && exclusions.ignoreLockedLayers && node.locked) excluded = 'locked';
      if (
        excluded === null &&
        exclusions.ignoreExternalInstanceInternals &&
        node.insideInstance &&
        node.component?.isRemote === true
      ) {
        excluded = 'instance-internal';
      }
      if (excluded === null && matchesAny(node.name, ignoredNames)) excluded = 'name-pattern';
    }

    if (excluded !== null) {
      reasons.push(excluded);
      note(excluded);
      nodes.push({ included: false, mask: FULLY_EXEMPT, reasons });
      continue;
    }

    // ── §9 structural: exempt from every category ────────────────────────────
    let mask: ExemptionMask = FULLY_ELIGIBLE;

    if (!forced) {
      // Ordered cheapest-first, and by certainty. Zero-area is arithmetic on two
      // numbers; clipped-out walks up to twelve ancestors. The first match wins, so
      // the reason a user sees is the most definite one that applied.
      let structural: ExclusionReasonCode | null = null;
      if (isZeroArea(node)) {
        structural = 'zero-area';
      } else if (exclusions.excludeFullyTransparent && isTransparent(node)) {
        structural = 'transparent';
      } else if (coverFrame.has(index)) {
        structural = 'cover-frame';
      } else if (exclusions.excludeClippedOut && isClippedOut(snapshot, index)) {
        structural = 'clipped-out';
      } else if (
        exclusions.excludeLooseCanvasContent &&
        node.depth === 0 &&
        !FRAME_LIKE.has(node.type) &&
        framedPages.has(node.pageIndex)
      ) {
        structural = 'loose-canvas';
      }

      if (structural !== null) {
        reasons.push(structural);
        note(structural);
        nodes.push({ included: false, mask: FULLY_EXEMPT, reasons });
        continue;
      }
    }

    // ── Stage 7: artwork classification, per-category ────────────────────────
    if (heuristics.enabled && !forced) {
      if (override !== null) {
        // Recorded rather than silent: seeing why a heuristic did *not* apply is as
        // useful as seeing why it did.
        reasons.push(override);
      } else {
        const { artwork, reason } = classify(node, index, subtree, classifier);
        if (artwork !== null && reason !== null) {
          mask = intersect(mask, ARTWORK_MASKS[artwork]);
          reasons.push(reason);
          note(reason);
        }
      }
    }

    for (const category of ALL_CATEGORIES) {
      if (!mask[category]) continue;
      // **Variable counts slots, every other category counts nodes** —
      // `HEALTH_SCORE.md` §4, decision D5. "A single frame may expose a dozen bindable
      // properties, and counting it once would make variable density wildly
      // overstated." Measured at 1.86 slots per node on the 50,000-node benchmark, so
      // reusing the node count would have halved the denominator and roughly doubled
      // every reported violation density.
      //
      // Slots nobody could inspect are excluded by `countBindableSlots`. Including
      // them would raise the denominator without ever being able to raise the
      // numerator — arithmetic that turns an unreadable file into a healthy one.
      counts[category] += category === 'variable' ? countBindableSlots(node, index) : 1;
    }

    nodes.push({ included: true, mask, reasons });
  }

  return { nodes, eligibleNodes: counts, excludedByReason: byReason };
}
