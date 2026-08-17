/**
 * The variable analyser — M9, `RULES.md` §7.
 *
 * Composed like the five before it: gather the eligible population once, build the
 * shared structures once, run every rule over them.
 *
 * The shared structures here are unusual in one way. Colour, typography, spacing,
 * layout and component all index *nodes*; this one indexes **slots** — one bindable
 * position each, per `HEALTH_SCORE.md` §4 — because a single frame exposes a dozen
 * bindable properties and counting it once would understate variable density by more
 * than a factor of two. The benchmark measures 1.86 slots per node.
 *
 * Pure. No Figma, no React, no `main/`, no async.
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
import { buildCatalogue, ModeIndex } from './catalogue';
import {
  matchSlots,
  ruleMatchedSlots,
  ruleUnmatchedColour,
  type UnknownTally,
  type VariableInput,
} from './rules';
import { slotsOf, type Slot } from './slots';
import { diagnose, type VariableDiagnostics } from './diagnostics';

export interface VariableAnalysis {
  readonly issues: readonly Issue[];
  readonly auditedNodes: number;
  /** The `HEALTH_SCORE.md` §4 denominator: inspectable bindable slots. */
  readonly bindableSlots: number;
  /** Slots nobody could inspect, by reason. Reported so a zero is readable. */
  readonly unknown: UnknownTally;
  /** Distinct mode assignments encountered — the index build count. */
  readonly modeAssignments: number;
  /**
   * Field evidence — what a real file could and could not establish.
   *
   * A zero from a `DSA-VAR-*` rule has five possible causes and they are
   * indistinguishable from the count alone. This tells them apart, and in particular
   * says when a rule **could not have fired** so absence is never recorded as a pass.
   */
  readonly diagnostics: VariableDiagnostics;
}

export interface VariableAnalyserOptions {
  readonly project: ProjectSettings;
  readonly performance: UserSettings['performance'];
  readonly eligibility: EligibilityReport;
}

export function analyseVariable(
  snapshot: FileSnapshot,
  options: VariableAnalyserOptions,
): VariableAnalysis {
  const nodes: { readonly index: number; readonly node: NodeSnapshot }[] = [];
  const slots: Slot[] = [];

  for (const [index, node] of snapshot.nodes.entries()) {
    if (options.eligibility.nodes[index]?.mask.variable !== true) continue;
    nodes.push({ index, node });
    slots.push(...slotsOf(node, index));
  }

  const context: AnalyserContext = {
    snapshot,
    eligibility: options.eligibility,
    project: options.project,
    performance: options.performance,
    nextIssueOrdinal: createOrdinals(),
  };

  const catalogue = buildCatalogue(snapshot);
  const modes = new ModeIndex(catalogue);
  const thresholds = options.project.detection.thresholds;

  const input: VariableInput = {
    context,
    project: options.project,
    nodes,
    slots,
    catalogue,
    modes,
    minColourNodes: thresholds.hardcodedColourMinNodes,
    nearestThreshold: options.project.detection.colour.similarityThreshold,
    // Observed, never assumed. `false` says only that no remote variable was seen.
    usesRemoteVariables: snapshot.variableCoverage?.usesRemoteVariables ?? false,
  };

  const result = matchSlots(input);
  const issues = [...ruleMatchedSlots(input, result), ...ruleUnmatchedColour(input, result)];

  return {
    issues,
    auditedNodes: nodes.length,
    bindableSlots: slots.filter((slot) => slot.state !== 'unknown').length,
    unknown: result.unknown,
    modeAssignments: modes.size,
    // Built from the pass that produced the findings, so the two cannot disagree —
    // the M8 lesson about a second pass being worse than no diagnostics at all.
    diagnostics: diagnose(input, result, issues),
  };
}

export {
  buildCatalogue,
  colourSlotKey,
  effectiveMode,
  MAX_ALIAS_DEPTH,
  ModeIndex,
  modeSignature,
  numberSlotKey,
  resolve,
  textSlotKey,
  valueKey,
} from './catalogue';
export type { Catalogue, MatchIndex, Resolved } from './catalogue';
export { compareCandidates, describe, rank } from './ranking';
export type { Candidate } from './ranking';
export { matchSlots, ruleMatchedSlots, ruleUnmatchedColour } from './rules';
export type { MatchResult, SlotMatch, UnknownTally, VariableInput } from './rules';
export {
  allowedScopes,
  countBindableSlots,
  scopePermits,
  SLOT_BOUND_KEY,
  SLOT_TYPE,
  slotsOf,
} from './slots';
export type { Slot, SlotField, SlotState } from './slots';
export { catalogueCensus, diagnose, formatDiagnostics } from './diagnostics';
export type { CatalogueCensus, RuleEvidence, VariableDiagnostics } from './diagnostics';
