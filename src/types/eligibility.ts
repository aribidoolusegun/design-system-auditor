/**
 * Eligibility — `ARCHITECTURE.md` §5, `IGNORE_HEURISTICS.md`.
 *
 * **Exemption is per category, never binary.** `IGNORE_HEURISTICS.md` §1 is built
 * on one case: an icon's *layout* should not be audited — its internal spacing is
 * drawing, not design-system spacing — but its *fill colour* absolutely should be,
 * and unbound icon fills are among the most common real defects in production
 * systems. A binary skip loses the second to avoid the first.
 *
 * That composes with scoring because `eligibleNodes` is already per category:
 * an icon leaves the layout, spacing and typography denominators while staying in
 * colour, variable and component. Numerator and denominator keep describing the
 * same population, which is the invariant the whole score rests on.
 */

import type { RuleCategory } from './rules';

/** Which categories may judge a node. `false` means exempt. */
export type ExemptionMask = Readonly<Record<RuleCategory, boolean>>;

/** Why a node was exempted or excluded. Carried for auditability — §12. */
export type ExclusionReasonCode =
  // Stages 3–6, whole-node exclusions.
  | 'hidden'
  | 'locked'
  | 'instance-internal'
  | 'name-pattern'
  // Stage 7 artwork classes — per-category.
  | 'icon'
  | 'illustration'
  | 'logo'
  // §9 structural — every category.
  | 'zero-area'
  | 'transparent'
  | 'clipped-out'
  | 'cover-frame'
  | 'loose-canvas'
  // §10 overrides, recorded so a user can see why a heuristic did *not* apply.
  | 'force-included'
  | 'participates-in-system'
  | 'component-definition'
  | 'explicit-selection';

export interface NodeEligibility {
  /** `false` when the node is out of scope for every category. */
  readonly included: boolean;
  readonly mask: ExemptionMask;
  /**
   * Every reason that applied, in pipeline order.
   *
   * Plural because they compose: a node can be classified an icon *and* be force
   * included, and §12 requires the user be able to see why a node was or was not
   * judged. A single reason would hide the override that mattered.
   */
  readonly reasons: readonly ExclusionReasonCode[];
}

export interface EligibilityReport {
  /** Parallel to `FileSnapshot.nodes`. */
  readonly nodes: readonly NodeEligibility[];
  /** Denominators per category — `HEALTH_SCORE.md` §4. */
  readonly eligibleNodes: Readonly<Record<RuleCategory, number>>;
  /** Counts per reason, for the UI's "what was skipped" disclosure. */
  readonly excludedByReason: Readonly<Partial<Record<ExclusionReasonCode, number>>>;
}

export const ALL_CATEGORIES: readonly RuleCategory[] = [
  'colour',
  'typography',
  'layout',
  'spacing',
  'component',
  'variable',
];

/** Every category may judge. The starting point for every node. */
export const FULLY_ELIGIBLE: ExemptionMask = {
  colour: true,
  typography: true,
  layout: true,
  spacing: true,
  component: true,
  variable: true,
};

export const FULLY_EXEMPT: ExemptionMask = {
  colour: false,
  typography: false,
  layout: false,
  spacing: false,
  component: false,
  variable: false,
};

/**
 * The exemption matrix — `IGNORE_HEURISTICS.md` §8.
 *
 * **Icons keep colour and variable.** The most consequential cell in the table and
 * the reason §1 rejects binary exclusion.
 *
 * **Illustrations and logos lose colour and variable.** One illustration can carry
 * more distinct fills than an entire product UI; auditing them would not add noise
 * so much as dominate `DSA-COL-001` and `DSA-COL-002` and bury the real findings.
 *
 * **All three keep component.** A detached icon component is still a detached
 * component, and duplicate icon components are a common library defect.
 */
export const ARTWORK_MASKS = {
  icon: {
    colour: true,
    typography: false,
    layout: false,
    spacing: false,
    component: true,
    variable: true,
  },
  illustration: {
    colour: false,
    typography: false,
    layout: false,
    spacing: false,
    component: true,
    variable: false,
  },
  logo: {
    colour: false,
    typography: false,
    layout: false,
    spacing: false,
    component: true,
    variable: false,
  },
} as const satisfies Record<'icon' | 'illustration' | 'logo', ExemptionMask>;
