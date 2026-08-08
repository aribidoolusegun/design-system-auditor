import { describe, expect, it } from 'vitest';
import { forAll, type Random } from './property';
import { stubScore, type EligibleNodes } from './scoring-stub';
import { loadFixture } from './fixtures';
import { RULE_REGISTRY, type Issue, type RuleCategory, type RuleId } from '../src/types/index';

/**
 * `HEALTH_SCORE.md` §11 invariants, against the stub — M1_PLAN.md W7 task 7.5.
 *
 * **This proves the harness, not the scorer.** The scorer is a stub and M3
 * replaces it. What is being established is that a §11 invariant can be *stated
 * and enforced* here, so M3 inherits a place to put them rather than inventing
 * one while also writing the formula.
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
  readonly eligibleNodes: EligibleNodes;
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
  ) as unknown as EligibleNodes;

  const issues = Array.from({ length: random.int(0, 12) }, () => {
    const rule = random.pick(RULE_REGISTRY);
    return makeIssue(rule.id, random.int(1, 40), random.bool(0.2));
  });

  return { eligibleNodes, issues };
}

const NO_NODES: EligibleNodes = {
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
      for (const category of stubScore(issues, eligibleNodes).categories) {
        expect(category.score).toBeGreaterThanOrEqual(0);
        expect(category.score).toBeLessThanOrEqual(100);
      }
    });
  });

  it('2 · overall is within 0–100 and an integer', () => {
    forAll({ runs: 200 }, generateCase, ({ eligibleNodes, issues }) => {
      const { overall } = stubScore(issues, eligibleNodes);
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
        ) as unknown as EligibleNodes,
      }),
      ({ eligibleNodes }) => {
        const score = stubScore([], eligibleNodes);
        expect(score.overall).toBe(100);
        expect(score.grade).toBe('A+');
      },
    );
  });

  it('4 · adding a violation never increases overall', () => {
    forAll({ runs: 200 }, generateCase, ({ eligibleNodes, issues }) => {
      const before = stubScore(issues, eligibleNodes).overall;
      const rule = SCORING_RULES[0];
      if (rule === undefined) throw new Error('registry has no scoring rules');
      const after = stubScore([...issues, makeIssue(rule.id, 5)], eligibleNodes).overall;
      expect(after).toBeLessThanOrEqual(before);
    });
  });

  it('5 · adding an unaffected eligible node never decreases overall', () => {
    forAll({ runs: 200 }, generateCase, ({ eligibleNodes, issues }) => {
      const before = stubScore(issues, eligibleNodes).overall;
      // More nodes at the same violation count is a lower density, so the score
      // can only hold or improve. A tool that penalised growth would be telling
      // teams not to add files.
      const grown: EligibleNodes = { ...eligibleNodes, colour: eligibleNodes.colour + 250 };
      expect(stubScore(issues, grown).overall).toBeGreaterThanOrEqual(before);
    });
  });

  it('6 · overallUnsuppressed is never above overall', () => {
    forAll({ runs: 200 }, generateCase, ({ eligibleNodes, issues }) => {
      const { overall, overallUnsuppressed } = stubScore(issues, eligibleNodes);
      expect(overallUnsuppressed).toBeLessThanOrEqual(overall);
    });
  });

  it('7 · a category with no eligible nodes is absent, not scored zero', () => {
    forAll({ runs: 100 }, generateCase, ({ eligibleNodes, issues }) => {
      const present = new Set(stubScore(issues, eligibleNodes).categories.map((c) => c.category));
      for (const category of CATEGORIES) {
        expect(present.has(category)).toBe(eligibleNodes[category] > 0);
      }
    });
  });

  it('8 · the same input scores identically, bit for bit', () => {
    forAll({ runs: 100 }, generateCase, ({ eligibleNodes, issues }) => {
      expect(stubScore(issues, eligibleNodes)).toEqual(stubScore(issues, eligibleNodes));
    });
  });

  it('9 · advisory-rule issues have no effect on any category score', () => {
    const rule = ADVISORY_RULES[0];
    if (rule === undefined) throw new Error('registry has no advisory rules');

    forAll({ runs: 200 }, generateCase, ({ eligibleNodes, issues }) => {
      const before = stubScore(issues, eligibleNodes);
      const after = stubScore([...issues, makeIssue(rule.id, 40)], eligibleNodes);
      // Both are surfaced in the list; only objective defects are punished.
      expect(after.overall).toBe(before.overall);
      expect(after.categories).toEqual(before.categories);
    });
  });
});

describe('fixture loader — W7 task 7.4', () => {
  /** The acceptance criterion: load and assert in under five lines. */
  it('loads a JSON fixture', () => {
    const snapshot = loadFixture<{ nodes: unknown[]; eligibleNodes: EligibleNodes }>(
      'snapshots/empty.json',
    );
    expect(snapshot.nodes).toHaveLength(0);
    expect(stubScore([], snapshot.eligibleNodes).overall).toBe(100);
  });

  it('names the file and lists what exists when a fixture is missing', () => {
    // A loader that returned undefined would surface three frames later as an
    // unrelated assertion failure.
    expect(() => loadFixture('snapshots/nope.json')).toThrow(/Fixture not found/);
    expect(() => loadFixture('snapshots/nope.json')).toThrow(/snapshots\/empty\.json/);
  });
});

describe('property runner', () => {
  it('reports the seed and the input on failure, so it reproduces', () => {
    expect(() => {
      forAll(
        { runs: 10, seed: 42 },
        (random) => random.int(0, 9),
        (n) => {
          expect(n).toBeLessThan(-1);
        },
      );
    }).toThrow(/Property failed on iteration \d+ \(seed \d+\)/);
  });

  it('is deterministic across runs', () => {
    const collect = (): number[] => {
      const seen: number[] = [];
      forAll(
        { runs: 20, seed: 7 },
        (random) => random.int(0, 1000),
        (n) => void seen.push(n),
      );
      return seen;
    };
    expect(collect()).toEqual(collect());
  });

  it('empty eligible counts score 100 — no categories, nothing to judge', () => {
    expect(stubScore([], NO_NODES)).toMatchObject({ overall: 100, grade: 'A+', categories: [] });
  });
});
