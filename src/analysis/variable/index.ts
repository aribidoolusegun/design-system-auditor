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

export interface VariableAnalysis {
  readonly issues: readonly Issue[];
  readonly auditedNodes: number;
  /** The `HEALTH_SCORE.md` §4 denominator: inspectable bindable slots. */
  readonly bindableSlots: number;
  /** Slots nobody could inspect, by reason. Reported so a zero is readable. */
  readonly unknown: UnknownTally;
  /** Distinct mode assignments encountered — the index build count. */
  readonly modeAssignments: number;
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

  return {
    issues: [...ruleMatchedSlots(input, result), ...ruleUnmatchedColour(input, result)],
    auditedNodes: nodes.length,
    bindableSlots: slots.filter((slot) => slot.state !== 'unknown').length,
    unknown: result.unknown,
    modeAssignments: modes.size,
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
