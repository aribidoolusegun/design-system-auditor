import { describe, expect, it } from 'vitest';
import {
  getRule,
  RULE_REGISTRY,
  RULES_MISSING_RATIONALE,
  rulesInCategory,
  type RuleCategory,
  type RuleId,
} from './index';

/**
 * The registry is generated from RULES.md, so these do not re-check the
 * transcription — `npm run verify:registry` does that by regenerating and
 * failing on any diff. What they check is that the generated data satisfies the
 * invariants the rest of the codebase will rely on.
 */
describe('rule registry', () => {
  it('carries every rule in RULES.md', () => {
    expect(RULE_REGISTRY).toHaveLength(31);
  });

  it('has unique IDs', () => {
    const ids = RULE_REGISTRY.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('has an ID whose prefix agrees with its category', () => {
    const prefix: Record<RuleCategory, string> = {
      colour: 'COL',
      typography: 'TYP',
      layout: 'LAY',
      spacing: 'SPC',
      component: 'CMP',
      variable: 'VAR',
    };
    for (const rule of RULE_REGISTRY) {
      expect(rule.id, `${rule.id} is categorised ${rule.category}`).toMatch(
        new RegExp(`^DSA-${prefix[rule.category]}-\\d{3}$`),
      );
    }
  });

  it('scores within the declared weight range, or not at all', () => {
    for (const rule of RULE_REGISTRY) {
      if (rule.scoring.scores) {
        expect(rule.scoring.weight, rule.id).toBeGreaterThanOrEqual(1);
        expect(rule.scoring.weight, rule.id).toBeLessThanOrEqual(5);
      }
    }
  });

  it('carries traceability and detection copy for every rule', () => {
    for (const rule of RULE_REGISTRY) {
      expect(rule.name, rule.id).not.toBe('');
      expect(rule.description, rule.id).not.toBe('');
      expect(rule.specOrigin, rule.id).not.toBe('');
    }
  });

  /**
   * Four rules have no "Why it exists" prose in RULES.md. Copy is M5 work.
   * Pinning the set means a new rule cannot be added without rationale and
   * quietly join the backlog — this fails if the gap grows.
   */
  it('has rationale for every rule except the four known gaps', () => {
    const missing = RULE_REGISTRY.filter((r) => r.rationale === '').map((r) => r.id);
    expect(missing.sort()).toEqual([...RULES_MISSING_RATIONALE].sort());
  });

  it('looks a rule up by ID', () => {
    expect(getRule('DSA-VAR-001').category).toBe('variable');
  });

  it('filters by category', () => {
    const variable = rulesInCategory('variable');
    expect(variable).toHaveLength(5);
    expect(variable.every((r) => r.id.startsWith('DSA-VAR-'))).toBe(true);
  });
});

/**
 * The point of deriving `RuleId` from the registry rather than branding a
 * string — DESIGN_REVIEW.md finding G7. These are compile-time assertions; if
 * they regress, the build fails rather than a test.
 */
describe('RuleId is a closed union derived from the registry', () => {
  it('accepts a registry ID', () => {
    const good: RuleId = 'DSA-COL-001';
    expect(good).toBe('DSA-COL-001');
  });

  it('rejects an ID that is not in the registry', () => {
    // @ts-expect-error — not a member of the registry, so not a RuleId. With a
    // branded string this line would compile, and the @ts-expect-error would
    // itself become the error — which is what makes this a real check.
    const bad: RuleId = 'DSA-XXX-999';
    expect(bad).toBe('DSA-XXX-999');
  });

  it('makes a keyed map total over categories', () => {
    // Omitting a category here is a compile error. The same mechanism applies
    // to Record<RuleId, T>: regenerating the registry after adding a rule to
    // RULES.md breaks every incomplete map until the new rule is handled.
    const label: Record<RuleCategory, string> = {
      colour: 'Colour',
      typography: 'Typography',
      layout: 'Layout',
      spacing: 'Spacing',
      component: 'Components',
      variable: 'Variables',
    };
    expect(Object.keys(label)).toHaveLength(6);
  });
});
