/**
 * The list model — filtering, grouping and flattening. Pure, no React.
 *
 * **This is the file that decides whether virtualisation is a later change or a later
 * rewrite.** `UI_SPEC.md` §6.5 wants the list virtualised, and §14.3 warns that
 * retrofitting it "means rewriting selection, keyboard navigation and scroll
 * restoration". The way out is to make the rendered thing a **flat array of rows**
 * from the start: grouping is resolved here, not in the component tree.
 *
 * With that in place, virtualisation becomes `rows.slice(start, end)` plus two spacer
 * elements. Nothing about a row, the roving tabindex or the selection model changes,
 * because all three already work on an index into this array rather than on a nested
 * structure.
 *
 * Kept free of React on purpose: every rule below is testable as a function call, and
 * the interesting bugs in a filtered, grouped, keyboard-navigable list are all in the
 * arithmetic rather than in the markup.
 */

import type { IssueHeader, RuleCategory, Severity } from '../../types/index';

/** `UI_SPEC.md` §3.3 — ordered most severe first, which is also filter order. */
export const SEVERITY_ORDER: readonly Severity[] = ['critical', 'high', 'medium', 'low'];

const SEVERITY_RANK: Readonly<Record<Severity, number>> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

export const ALL_CATEGORIES: readonly RuleCategory[] = [
  'colour',
  'typography',
  'layout',
  'spacing',
  'component',
  'variable',
];

export interface Filters {
  /** Free text. Matches rule name, title, rule ID and the representative layer name. */
  readonly text: string;
  /** Empty means every category — not "no categories". */
  readonly categories: readonly RuleCategory[];
  /** Empty means every severity. */
  readonly severities: readonly Severity[];
  readonly showSuppressed: boolean;
}

export const NO_FILTERS: Filters = {
  text: '',
  categories: [],
  severities: [],
  showSuppressed: false,
};

export function hasActiveFilters(filters: Filters): boolean {
  return (
    filters.text.trim() !== '' ||
    filters.categories.length > 0 ||
    filters.severities.length > 0 ||
    filters.showSuppressed
  );
}

/**
 * Does one issue survive the filters?
 *
 * **An empty selection means "all", never "none".** The opposite reading is the single
 * most common way a filtered list ends up empty for a reason the user cannot see, and
 * §7 names that as "the leading cause of *the plugin says there are no issues* support
 * tickets".
 */
export function matches(issue: IssueHeader, filters: Filters): boolean {
  if (issue.suppressed && !filters.showSuppressed) return false;

  if (filters.categories.length > 0 && !filters.categories.includes(issue.category)) return false;
  if (filters.severities.length > 0 && !filters.severities.includes(issue.severity)) return false;

  const text = filters.text.trim().toLowerCase();
  if (text === '') return true;

  // §7's stated match surface: rule name, value, layer name, rule ID. `title` carries
  // the value for value-scoped rules, which is why it stands in for both.
  return (
    issue.title.toLowerCase().includes(text) ||
    issue.ruleId.toLowerCase().includes(text) ||
    issue.representative.name.toLowerCase().includes(text) ||
    issue.category.includes(text)
  );
}

export function filterIssues(
  issues: readonly IssueHeader[],
  filters: Filters,
): readonly IssueHeader[] {
  return issues.filter((issue) => matches(issue, filters));
}

export interface IssueGroup {
  /** The rule ID — `UI_SPEC.md` §6.2 groups by rule, the unit of action. */
  readonly key: string;
  readonly title: string;
  readonly ruleId: string;
  readonly category: RuleCategory;
  readonly severity: Severity;
  readonly issues: readonly IssueHeader[];
  /** Sum of `occurrenceCount`, not `issues.length` — see `DATA_MODEL.md` §3.3. */
  readonly occurrences: number;
}

/**
 * Groups by rule — `UI_SPEC.md` §6.2.
 *
 * §6.2 argues the case and it is worth restating: a rule is a unit of *action*
 * ("apply text styles to these 18 nodes" is one decision executed eighteen times),
 * while a category is a unit of *reporting*, and "typography" is not something anyone
 * can do. Grouping by category produces a folder of 62 unrelated rows.
 *
 * Ordered by severity, then by occurrence count, then by rule ID. The last is what
 * keeps the list stable between two scans of an unchanged file — without it, ties fall
 * back to `Map` insertion, which is analyser arrival order.
 */
export function groupByRule(issues: readonly IssueHeader[]): readonly IssueGroup[] {
  const byRule = new Map<string, IssueHeader[]>();

  for (const issue of issues) {
    const existing = byRule.get(issue.ruleId);
    if (existing === undefined) byRule.set(issue.ruleId, [issue]);
    else existing.push(issue);
  }

  const groups: IssueGroup[] = [];

  for (const [ruleId, members] of byRule) {
    const first = members[0];
    if (first === undefined) continue;

    groups.push({
      key: ruleId,
      title: first.title,
      ruleId,
      category: first.category,
      // The most severe member, not the first. A group headed "LOW" containing a
      // critical finding is worse than no severity label at all.
      severity: members.reduce<Severity>(
        (worst, issue) =>
          SEVERITY_RANK[issue.severity] < SEVERITY_RANK[worst] ? issue.severity : worst,
        'low',
      ),
      issues: members,
      occurrences: members.reduce((sum, issue) => sum + issue.occurrenceCount, 0),
    });
  }

  return groups.sort(
    (a, b) =>
      SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
      b.occurrences - a.occurrences ||
      (a.ruleId < b.ruleId ? -1 : 1),
  );
}

/**
 * What to fix first — presentation only.
 *
 * **No new analysis.** `ScanSummary.recommendations` already answers this question and
 * already carries `estimatedScoreGain`, computed unrounded in `scoring/recommend.ts`
 * because "the question users actually ask is *what should I fix first*, and the answer
 * is best value per unit of effort — not highest severity". Until now that answer only
 * appeared on the Overview tab, which is the one place a user is *not* looking when they
 * are working through findings.
 *
 * This selects, it does not rank: the ordering is the recommender's, and the fallback is
 * `groupByRule`'s existing severity → occurrences → ruleId sort. Both are unchanged.
 *
 * `null` when nothing is visible, so the caller renders no card rather than an empty one.
 */
export interface Priority {
  readonly group: IssueGroup;
  /** `null` when no recommendation covers this rule — the card then omits the estimate. */
  readonly estimatedScoreGain: number | null;
}

export interface PriorityInput {
  readonly ruleIds: readonly string[];
  readonly estimatedScoreGain: number;
}

export function topPriority(
  groups: readonly IssueGroup[],
  recommendations: readonly PriorityInput[],
): Priority | null {
  // The recommender's own order. Walking it rather than re-sorting means the card and the
  // Overview's headline recommendation can never disagree.
  for (const recommendation of recommendations) {
    for (const ruleId of recommendation.ruleIds) {
      const group = groups.find((one) => one.ruleId === ruleId);
      if (group !== undefined) {
        return { group, estimatedScoreGain: recommendation.estimatedScoreGain };
      }
    }
  }

  // No recommendation survived the filters. The most severe, highest-volume visible
  // group is still the honest answer to "what first" — it just carries no estimate.
  const first = groups[0];
  return first === undefined ? null : { group: first, estimatedScoreGain: null };
}

/**
 * One rendered line. A discriminated union, so a row component cannot read a field the
 * other kind does not have.
 */
/**
 * How many children one expanded group renders before it stops — M4.
 *
 * **This is the bound that makes an unvirtualised list safe**, and it is a measured
 * number rather than a guess. A value-scoped rule produces one issue per distinct
 * value, and `DISTINCT_COLOUR_CAP` lets `DSA-COL-001` reach 20,000 on a pathological
 * file. Expanding that single group would put 20,001 rows in the DOM.
 *
 * Realistic files are nowhere near it — a 50,000-node synthetic file with a 400-colour
 * palette produces 402 issues across 2 groups — but "realistic" is not a guarantee, and
 * M5 adds five more analysers to the same list.
 *
 * 100 keeps a fully expanded 31-group list at ~3,100 rows, which every browser renders
 * without complaint, while leaving the common case untouched.
 */
export const GROUP_RENDER_CAP = 100;

export type Row =
  | {
      readonly kind: 'group';
      readonly key: string;
      readonly group: IssueGroup;
      readonly expanded: boolean;
      /** Zero for a group. Present on both so callers need no narrowing to indent. */
      readonly depth: 0;
    }
  | {
      readonly kind: 'issue';
      readonly key: string;
      readonly issue: IssueHeader;
      readonly groupKey: string;
      readonly depth: 1;
    }
  | {
      /**
       * The tail of a group that was capped.
       *
       * `UI_SPEC.md` §12.4's connecting principle: a partial result is always labelled
       * as partial. Silently rendering the first hundred of four hundred findings would
       * be exactly the under-reporting the review calls this product's worst failure —
       * so the row states the number withheld and offers to show them.
       */
      readonly kind: 'more';
      readonly key: string;
      readonly groupKey: string;
      readonly hidden: number;
      readonly depth: 1;
    };

/**
 * Groups → the flat array the list renders.
 *
 * **Collapsed groups contribute exactly one row.** That is what keeps the default view
 * bounded: there are 31 rules in the registry, so a fully collapsed list is at most 31
 * rows however many findings the file holds. Expansion is opt-in and per group, so the
 * rendered count only grows where the user has asked to look.
 */
export function flattenRows(
  groups: readonly IssueGroup[],
  expanded: ReadonlySet<string>,
  /** Per-group overrides, set when the user asks to see a capped group in full. */
  shownPerGroup: ReadonlyMap<string, number> = new Map(),
): readonly Row[] {
  const rows: Row[] = [];

  for (const group of groups) {
    const isExpanded = expanded.has(group.key);
    rows.push({ kind: 'group', key: group.key, group, expanded: isExpanded, depth: 0 });

    if (!isExpanded) continue;

    const cap = shownPerGroup.get(group.key) ?? GROUP_RENDER_CAP;
    const shown = group.issues.slice(0, cap);

    for (const issue of shown) {
      rows.push({
        kind: 'issue',
        key: `${group.key}:${issue.id}`,
        issue,
        groupKey: group.key,
        depth: 1,
      });
    }

    const hidden = group.issues.length - shown.length;
    if (hidden > 0) {
      rows.push({ kind: 'more', key: `${group.key}:more`, groupKey: group.key, hidden, depth: 1 });
    }
  }

  return rows;
}

/**
 * The visible slice for a scroll offset — **unused by the current list, on purpose**.
 *
 * `DEPENDENCIES.md` defers the virtualisation decision and M4 renders every row. This
 * exists as the seam: introducing windowing means calling this and rendering
 * `rows.slice(start, end)` between two spacers, with no change to `Row`, to the row
 * components, to the roving tabindex or to selection — all of which already address
 * rows by their index in the flat array.
 *
 * Exported and tested rather than commented, so the claim that virtualisation is a
 * later *slice* rather than a later *rewrite* is verified rather than asserted.
 */
export interface VisibleRange {
  readonly start: number;
  readonly end: number;
  readonly padTop: number;
  readonly padBottom: number;
}

export function visibleRange(
  scrollTop: number,
  viewportHeight: number,
  rowHeight: number,
  total: number,
  overscan = 6,
): VisibleRange {
  if (rowHeight <= 0 || total <= 0) return { start: 0, end: 0, padTop: 0, padBottom: 0 };

  const first = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
  const visible = Math.ceil(viewportHeight / rowHeight) + overscan * 2;
  const last = Math.min(total, first + visible);

  return {
    start: first,
    end: last,
    padTop: first * rowHeight,
    padBottom: Math.max(0, (total - last) * rowHeight),
  };
}
