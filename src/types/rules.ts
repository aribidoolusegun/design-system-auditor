/**
 * Rule vocabulary — RULES.md §1, DATA_MODEL.md §3.
 *
 * **Rules are data, not code.** A rule is a declaration in a registry;
 * analysers emit rule IDs and occurrences. That buys filtering, per-rule
 * enable/disable, score weighting, settings overrides and future localisation
 * for free, and stops "add a rule" meaning "edit five files".
 */

import type { Confidence, Severity } from './core';
import type { FixKind } from './fixes';
import { RULE_REGISTRY } from './rule-registry';

export type RuleCategory =
  'colour' | 'typography' | 'layout' | 'spacing' | 'component' | 'variable';

/**
 * `weight` is the per-violation cost *within the rule's own category*, not a
 * share of the overall score — category weights and normalisation live in
 * HEALTH_SCORE.md. Keeping them separate means rebalancing a category does not
 * require touching every rule in it.
 *
 * `scores: false` is not a lesser rule; it is an advisory one. Only objective
 * defects move the score. If the number moves because the tool disagrees with a
 * team's conventions it becomes an argument rather than a measurement, and users
 * stop trusting it. RULES.md §1.1.
 */
export type ScoringPolicy =
  { readonly scores: false } | { readonly scores: true; readonly weight: 1 | 2 | 3 | 4 | 5 };

/** How a rule's findings are identified across runs. DATA_MODEL.md §2. */
export type FingerprintStrategy = 'node' | 'value' | 'cluster';

export interface RuleDefinition {
  readonly id: string;
  readonly name: string;
  readonly category: RuleCategory;
  /** What it detects, one sentence. */
  readonly description: string;
  /** Why a team should care. */
  readonly rationale: string;
  readonly defaultSeverity: Severity;
  readonly confidence: Confidence;
  readonly scoring: ScoringPolicy;
  readonly fingerprintStrategy: FingerprintStrategy;
  /** Present iff auto-fixable. */
  readonly fixKind?: FixKind;
  readonly enabledByDefault: boolean;
  /** Traceability to SPEC.md. */
  readonly specOrigin: string;
}

/**
 * Derived from the registry rather than declared alongside it.
 *
 * One source of truth, so the union cannot drift from the data. Adding a rule
 * widens the union, which turns every non-exhaustive `switch` over rules into a
 * compile error — the property worth having across 31 rules and rising, and the
 * reason a branded string was rejected. DESIGN_REVIEW.md finding G7.
 */
export type RuleId = (typeof RULE_REGISTRY)[number]['id'];

export { RULE_REGISTRY, RULES_MISSING_RATIONALE } from './rule-registry';

/** Lookup by ID. Built once; the registry is immutable. */
const BY_ID: ReadonlyMap<string, RuleDefinition> = new Map(
  RULE_REGISTRY.map((rule) => [rule.id, rule]),
);

export function getRule(id: RuleId): RuleDefinition {
  const rule = BY_ID.get(id);
  // Unreachable while `id` is a RuleId, but the registry is generated and the
  // map is built at module load — an empty map would otherwise fail far away
  // from the cause.
  if (rule === undefined) throw new Error(`No rule definition for ${id}`);
  return rule;
}

export function rulesInCategory(category: RuleCategory): readonly RuleDefinition[] {
  return RULE_REGISTRY.filter((rule) => rule.category === category);
}
