import { describe, expect, it } from 'vitest';
import { score } from '../src/analysis/index';
import {
  RULE_REGISTRY,
  type EligibleNodeCounts,
  type Issue,
  type RuleCategory,
  type RuleId,
} from '../src/types/index';
import { forAll, type Random } from './property';

/**
 * `HEALTH_SCORE.md` §11 invariants — against the **real** scorer, M3.
 *
 * These were written at W7 against a stub, to establish that a §11 invariant could be
 * stated and enforced before M3 had a formula to enforce it on. The stub is gone and
 * the assertions now run on `analysis/scoring`, unchanged in substance — which was the
 * point of writing them first: the invariants were not tuned to fit the implementation,
 * because the implementation did not exist when they were written.
 *
 * Property-based rather than example-based. §11 says these hold for *every* report, and
 * two hundred generated files per invariant is a stronger claim than six hand-picked
 * ones — particularly for 4 and 5, which are about monotonicity and which a fixed
 * example can satisfy by luck.
 */

const CATEGORIES: readonly RuleCategory[] = [
  'colour',
  'typography',
  'layout',
  'spacing',
  'component',
  'variable',
];

const SCORING_RULES = RULE_REGISTRY.filter((rule) => rule.scoring.scores);
const ADVISORY_RULES = RULE_REGISTRY.filter((rule) => !rule.scoring.scores);

interface GeneratedCase {
  readonly eligibleNodes: EligibleNodeCounts;
  readonly issues: readonly Issue[];
}

function makeIssue(ruleId: RuleId, occurrenceCount: number, suppressed = false): Issue {
  const rule = RULE_REGISTRY.find((r) => r.id === ruleId);
  if (rule === undefined) throw new Error(`no such rule: ${ruleId}`);
  return {
    id: `i-${ruleId}-${String(occurrenceCount)}`,
    fingerprint: `${ruleId}:x`,
    ruleId,
    category: rule.category,
    severity: rule.defaultSeverity,
    confidence: rule.confidence,
    title: rule.name,
    detail: rule.description,
    occurrences: [],
    occurrenceCount,
    suppressed,
  };
}

function generateCase(random: Random): GeneratedCase {
  const eligibleNodes = Object.fromEntries(
    CATEGORIES.map((category) => [category, random.int(0, 500)]),
  ) as unknown as EligibleNodeCounts;

  const issues = Array.from({ length: random.int(0, 12) }, () => {
    const rule = random.pick(RULE_REGISTRY);
    return makeIssue(rule.id, random.int(1, 40), random.bool(0.2));
  });

  return { eligibleNodes, issues };
}

const NO_NODES: EligibleNodeCounts = {
  colour: 0,
  typography: 0,
  layout: 0,
  spacing: 0,
  component: 0,
  variable: 0,
};

describe('HEALTH_SCORE.md §11 invariants — property tests', () => {
  it('1 · every category score is within 0–100', () => {
    forAll({ runs: 200 }, generateCase, ({ eligibleNodes, issues }) => {
      for (const category of score(issues, eligibleNodes).categories) {
        expect(category.score).toBeGreaterThanOrEqual(0);
        expect(category.score).toBeLessThanOrEqual(100);
      }
    });
  });

  it('2 · overall is within 0–100 and an integer', () => {
    forAll({ runs: 200 }, generateCase, ({ eligibleNodes, issues }) => {
      const { overall } = score(issues, eligibleNodes);
      expect(overall).toBeGreaterThanOrEqual(0);
      expect(overall).toBeLessThanOrEqual(100);
      expect(Number.isInteger(overall)).toBe(true);
    });
  });

  /**
   * The invariant task 7.5 names. A clean file must score 100 — anything less
   * means the tool is punishing a file for existing, and no amount of correct
   * arithmetic elsewhere recovers that credibility.
   */
  it('3 · zero violations across all categories implies overall === 100', () => {
    forAll(
      { runs: 200 },
      (random) => ({
        eligibleNodes: Object.fromEntries(
          CATEGORIES.map((category) => [category, random.int(0, 5000)]),
        ) as unknown as EligibleNodeCounts,
      }),
      ({ eligibleNodes }) => {
        const result = score([], eligibleNodes);
        expect(result.overall).toBe(100);
        expect(result.grade).toBe('A+');
      },
    );
  });

  it('4 · adding a violation never increases overall', () => {
    forAll({ runs: 200 }, generateCase, ({ eligibleNodes, issues }) => {
      const before = score(issues, eligibleNodes).overall;
      const rule = SCORING_RULES[0];
      if (rule === undefined) throw new Error('registry has no scoring rules');
      const after = score([...issues, makeIssue(rule.id, 5)], eligibleNodes).overall;
      expect(after).toBeLessThanOrEqual(before);
    });
  });

  it('5 · adding an unaffected eligible node never decreases overall', () => {
    forAll({ runs: 200 }, generateCase, ({ eligibleNodes, issues }) => {
      const before = score(issues, eligibleNodes).overall;
      // More nodes at the same violation count is a lower density, so the score
      // can only hold or improve. A tool that penalised growth would be telling
      // teams not to add files.
      const grown: EligibleNodeCounts = { ...eligibleNodes, colour: eligibleNodes.colour + 250 };
      expect(score(issues, grown).overall).toBeGreaterThanOrEqual(before);
    });
  });

  it('6 · overallUnsuppressed is never above overall', () => {
    forAll({ runs: 200 }, generateCase, ({ eligibleNodes, issues }) => {
      const { overall, overallUnsuppressed } = score(issues, eligibleNodes);
      expect(overallUnsuppressed).toBeLessThanOrEqual(overall);
    });
  });

  it('7 · a category with no eligible nodes is absent, not scored zero', () => {
    forAll({ runs: 100 }, generateCase, ({ eligibleNodes, issues }) => {
      const present = new Set(score(issues, eligibleNodes).categories.map((c) => c.category));
      for (const category of CATEGORIES) {
        expect(present.has(category)).toBe(eligibleNodes[category] > 0);
      }
    });
  });

  it('8 · the same input scores identically, bit for bit', () => {
    forAll({ runs: 100 }, generateCase, ({ eligibleNodes, issues }) => {
      expect(score(issues, eligibleNodes)).toEqual(score(issues, eligibleNodes));
    });
  });

  it('9 · advisory-rule issues have no effect on any category score', () => {
    const rule = ADVISORY_RULES[0];
    if (rule === undefined) throw new Error('registry has no advisory rules');

    forAll({ runs: 200 }, generateCase, ({ eligibleNodes, issues }) => {
      const before = score(issues, eligibleNodes);
      const after = score([...issues, makeIssue(rule.id, 40)], eligibleNodes);
      // Both are surfaced in the list; only objective defects are punished.
      expect(after.overall).toBe(before.overall);
      expect(after.categories).toEqual(before.categories);
    });
  });
});

describe('empty input', () => {
  it('scores 100 with no categories at all', () => {
    expect(score([], NO_NODES)).toMatchObject({ overall: 100, grade: 'A+', categories: [] });
  });
});
