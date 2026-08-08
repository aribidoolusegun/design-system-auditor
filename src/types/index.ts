/**
 * Shared type vocabulary — DATA_MODEL.md.
 *
 * Single barrel per M1_PLAN.md W5 acceptance. Everything exported here must be
 * structured-clone safe: no classes, no functions, no `Date`, no `Map`/`Set` in
 * persisted shapes. DATA_MODEL.md §1.
 *
 * Populated incrementally through M1 task 5. Present: 5.5 and 5.7, plus the
 * parts of 5.1 and 5.2 they depend on. Still to come: `Issue`, `FixDescriptor`,
 * `AuditReport`, `ScanStats`, `HealthScore`, settings and entitlements.
 */

export type { Confidence, Fingerprint, IssueId, NodeRef, Severity } from './core';
export type { FixKind } from './fixes';
export type {
  FingerprintStrategy,
  RuleCategory,
  RuleDefinition,
  RuleId,
  ScoringPolicy,
} from './rules';
export { getRule, RULE_REGISTRY, RULES_MISSING_RATIONALE, rulesInCategory } from './rules';
export type { EncodedSuppression, ExclusionReason, SuppressionRecord } from './suppression';
export { SUPPRESSION_SCHEMA_VERSION } from './suppression';
