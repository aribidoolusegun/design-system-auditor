/**
 * The layout analyser — M7, `RULES.md` §4.
 *
 * Composed like colour, typography and spacing: gather the eligible population once,
 * build the reverse child index once, then run every rule over those shared
 * structures. Four rules, one traversal, one O(n) index.
 *
 * Pure. No Figma, no React, no `main/`, no async. The one thing this category needs
 * that the others did not is *structure*, and `geometry.ts` supplies it from the
 * snapshot's own `parentIndex` rather than from any new API call.
 */

import type {
  EligibilityReport,
  FileSnapshot,
  Issue,
  NodeSnapshot,
  ProjectSettings,
  UserSettings,
} from '../../types/index';
import { createOrdinals, type AnalyserContext } from '../rules/context';
import { childIndex, type ChildIndex } from './geometry';
import { LAYOUT_RULES, type LayoutInput } from './rules';

export interface LayoutAnalysis {
  readonly issues: readonly Issue[];
  readonly auditedNodes: number;
  /** Kept so a test can assert the index was built rather than the tree re-scanned. */
  readonly children: ChildIndex;
}

export interface LayoutAnalyserOptions {
  readonly project: ProjectSettings;
  readonly performance: UserSettings['performance'];
  readonly eligibility: EligibilityReport;
}

export function analyseLayout(
  snapshot: FileSnapshot,
  options: LayoutAnalyserOptions,
): LayoutAnalysis {
  /**
   * The audited population — the shared eligibility mask and nothing else.
   *
   * No type filter here: each rule narrows to what it can read, because LAY-001 wants
   * frames, LAY-002 wants groups and LAY-004 accepts either. Re-deciding exclusions
   * would be a second policy competing with `IGNORE_HEURISTICS.md`.
   */
  const nodes: { readonly index: number; readonly node: NodeSnapshot }[] = [];

  for (const [index, node] of snapshot.nodes.entries()) {
    if (options.eligibility.nodes[index]?.mask.layout !== true) continue;
    nodes.push({ index, node });
  }

  const context: AnalyserContext = {
    snapshot,
    eligibility: options.eligibility,
    project: options.project,
    performance: options.performance,
    nextIssueOrdinal: createOrdinals(),
  };

  // Built once and shared. Four rules each scanning for their own children would be
  // the O(n²) the readiness review flagged as the category's main structural risk.
  const children = childIndex(snapshot);

  const input: LayoutInput = {
    context,
    snapshot,
    project: options.project,
    eligibility: options.eligibility,
    nodes,
    children,
    tolerance: options.project.detection.thresholds.autoLayoutAlignTolerance,
  };

  const issues: Issue[] = [];
  for (const rule of LAYOUT_RULES) issues.push(...rule(input));

  return { issues, auditedNodes: nodes.length, children };
}

export {
  auditableChildren,
  childIndex,
  closeEnough,
  consistentGaps,
  extentOf,
  sharesAlignment,
  stackEvidence,
  DIMENSION_TOLERANCE,
} from './geometry';
export type { ChildIndex, Extent, StackEvidence } from './geometry';
export {
  ruleFixedWhereHugFits,
  ruleFrameShouldUseAutoLayout,
  ruleGroupInsteadOfFrame,
  ruleRedundantWrapper,
} from './rules';
export type { LayoutInput } from './rules';
