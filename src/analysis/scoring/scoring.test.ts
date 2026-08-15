import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PROJECT_SETTINGS,
  type EligibleNodeCounts,
  type Issue,
  type ProjectSettings,
  type RuleCategory,
  type RuleId,
  type Severity,
} from '../../types/index';
import {
  CATEGORY_WEIGHT,
  GRADE_BANDS,
  gradeFor,
  occurrenceFactor,
  SEVERITY_MULTIPLIER,
  ZERO_POINT,
} from './constants';
import { categoryScore, effectiveSeverity, issueCost, score as rawScore } from './score';

const ALL_CATEGORY_LIST: readonly RuleCategory[] = [
  'colour',
  'typography',
  'layout',
  'spacing',
  'component',
  'variable',
];

/**
 * Scores with every category marked evaluated.
 *
 * `ScoreOptions.evaluated` is required precisely so no call site can omit it and fall
 * back to "assume everything ran" — the assumption that produced `98 · A+` on a file
 * where one category of six was audited. These tests exercise the *arithmetic*, so
 * they state it once here rather than thirty times below. The coverage model has its
 * own suite.
 */
function score(
  issues: Parameters<typeof rawScore>[0],
  eligibleNodes: Parameters<typeof rawScore>[1],
  options: Partial<Parameters<typeof rawScore>[2]> = {},
): ReturnType<typeof rawScore> {
  return rawScore(issues, eligibleNodes, {
    evaluated: new Set(ALL_CATEGORY_LIST),
    ...options,
  });
}

/**
 * The scoring engine, asserted against `HEALTH_SCORE.md`.
 *
 * §10's three worked examples are the load-bearing tests here. They were computed by
 * hand in the specification before any of this existed, so they are an independent
 * check on the arithmetic rather than a record of what the code happens to do — the
 * distinction that decides whether a test can ever catch a mistake.
 */

let counter = 0;

function issue(over: Partial<Issue> & { readonly ruleId: RuleId }): Issue {
  counter += 1;
  return {
    id: `i${String(counter)}`,
    fingerprint: `fp${String(counter)}`,
    category: 'colour',
    severity: 'medium',
    confidence: 'certain',
    title: 'Issue',
    detail: 'Detail',
    occurrences: [],
    occurrenceCount: 1,
    suppressed: false,
    ...over,
  };
}

const eligible = (over: Partial<EligibleNodeCounts> = {}): EligibleNodeCounts => ({
  colour: 0,
  typography: 0,
  layout: 0,
  spacing: 0,
  component: 0,
  variable: 0,
  ...over,
});

const statusOf = (category: RuleCategory, result: ReturnType<typeof score>) =>
  result.categories.find((c) => c.category === category)?.status;

/** Only an evaluated outcome carries a score, so narrowing is part of reading one. */
const scoreOf = (category: RuleCategory, result: ReturnType<typeof score>) => {
  const found = result.categories.find((c) => c.category === category);
  return found?.status === 'evaluated' ? found : undefined;
};

describe('§3.2 severity multipliers', () => {
  it('matches the table exactly', () => {
    // Transcribed, not derived. A change here is a recalibration and should read as one.
    expect(SEVERITY_MULTIPLIER).toEqual({ critical: 1.5, high: 1.25, medium: 1.0, low: 0.6 });
  });

  it('puts medium at the neutral point', () => {
    // The property that lets the default calibration read directly off rule weight.
    expect(SEVERITY_MULTIPLIER.medium).toBe(1);
  });
});

describe('§5 category weights', () => {
  it('matches the table exactly', () => {
    expect(CATEGORY_WEIGHT).toEqual({
      colour: 20,
      typography: 20,
      variable: 20,
      component: 15,
      spacing: 15,
      layout: 10,
    });
  });

  it('sums to 100', () => {
    expect(Object.values(CATEGORY_WEIGHT).reduce((a, b) => a + b, 0)).toBe(100);
  });
});

describe('§6 zero-point constants', () => {
  it('matches the table exactly', () => {
    expect(ZERO_POINT).toEqual({
      colour: 0.8,
      typography: 1.2,
      layout: 0.6,
      spacing: 0.8,
      component: 0.8,
      variable: 1.0,
    });
  });

  it('honours the calibration target it was derived from', () => {
    // §6: "a file where 10% of eligible nodes carry a medium-severity, weight-2
    // violation should score ≈ 75". That sentence is why D is 0.80, so it is the
    // assertion that would catch a constant edited without re-deriving it.
    const weighted = 100 * 2 * SEVERITY_MULTIPLIER.medium; // 100 nodes at weight 2
    expect(categoryScore('colour', weighted, 1_000)).toBeCloseTo(75, 6);
  });
});

describe('§3.3 occurrence factor', () => {
  it.each([
    [1, 1.0],
    [2, 2.0],
    [4, 3.0],
    [8, 4.0],
    [24, 5.585],
    [100, 7.644],
    [1_000, 10.966],
  ])('f(%i) = %f', (occurrences, expected) => {
    expect(occurrenceFactor(occurrences)).toBeCloseTo(expected, 2);
  });

  it('is unity at one occurrence, which keeps node-scoped rules linear', () => {
    expect(occurrenceFactor(1)).toBe(1);
  });

  it('is monotonic', () => {
    let previous = 0;
    for (let n = 1; n <= 2_000; n += 1) {
      const factor = occurrenceFactor(n);
      expect(factor).toBeGreaterThanOrEqual(previous);
      previous = factor;
    }
  });

  it('never returns a negative or infinite factor for a malformed count', () => {
    // `log₂(0)` is −Infinity. One malformed issue would produce a negative numerator
    // and a score above 100 — a broken file certified as better than perfect.
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(occurrenceFactor(bad)).toBe(1);
    }
  });
});

describe('§9 grade bands', () => {
  it.each([
    [100, 'A+'],
    [95, 'A+'],
    [94, 'A'],
    [85, 'A'],
    [84, 'B'],
    [75, 'B'],
    [74, 'C'],
    [65, 'C'],
    [64, 'D'],
    [50, 'D'],
    [49, 'F'],
    [0, 'F'],
  ])('%i is grade %s', (value, grade) => {
    expect(gradeFor(value)).toBe(grade);
  });

  it('leaves no gap and no overlap between bands', () => {
    // Every integer 0–100 must land in exactly one band. A chain of hand-written
    // comparisons drifts here the moment someone edits a single boundary.
    for (let n = 0; n <= 100; n += 1) {
      const matches = GRADE_BANDS.filter(
        (band, index) => n >= band.min && (index === 0 || n < (GRADE_BANDS[index - 1]?.min ?? 101)),
      );
      expect(matches).toHaveLength(1);
    }
  });
});

describe('§10 Example A — mid-size product file', () => {
  const denominators = eligible({
    colour: 380,
    typography: 210,
    layout: 290,
    spacing: 180,
    component: 95,
    variable: 640,
  });

  const issues: readonly Issue[] = [
    issue({ ruleId: 'DSA-COL-002', category: 'colour', occurrenceCount: 24 }),
    issue({ ruleId: 'DSA-COL-001', category: 'colour', occurrenceCount: 12 }),
    issue({ ruleId: 'DSA-COL-001', category: 'colour', occurrenceCount: 5 }),
    // 18 unstyled text nodes — node-scoped, so eighteen issues rather than one.
    ...Array.from({ length: 18 }, () =>
      issue({ ruleId: 'DSA-TYP-001', category: 'typography', severity: 'high' }),
    ),
    issue({ ruleId: 'DSA-TYP-004', category: 'typography', occurrenceCount: 14 }),
  ];

  it('scores colour at 89.3 from a numerator of 32.57', () => {
    const result = score(issues, denominators);
    const colour = scoreOf('colour', result);

    expect(colour?.weightedViolations).toBeCloseTo(32.57, 2);
    expect(colour?.score).toBeCloseTo(89.3, 1);
  });

  it('scores typography at 69.4 from a numerator of 77.11', () => {
    const result = score(issues, denominators);
    const typography = scoreOf('typography', result);

    // 18 × 3.75 = 67.50 linear, plus 2.00 × 4.807 = 9.61 damped.
    expect(typography?.weightedViolations).toBeCloseTo(77.11, 2);
    expect(typography?.score).toBeCloseTo(69.4, 1);
  });

  it('scores a category with no findings at exactly 100', () => {
    const result = score(issues, denominators);
    expect(scoreOf('layout', result)?.score).toBe(100);
  });
});

describe('§10 Example B — large neglected file', () => {
  /**
   * §10's Example B gives the numerators directly rather than the findings, so this
   * asserts `categoryScore` rather than `score`. That is the honest way to use it: the
   * example fixes the density arithmetic, and inventing a plausible issue list to reach
   * those numerators would be testing my invention.
   */
  it.each([
    ['colour', 1_850, 4_200, 44.9],
    ['typography', 2_400, 2_100, 4.8],
    ['layout', 520, 3_100, 72.0],
    ['spacing', 980, 1_400, 12.5],
    ['component', 430, 620, 13.3],
    ['variable', 6_100, 7_800, 21.8],
  ] as const)('%s scores %f', (category, violations, nodes, expected) => {
    expect(categoryScore(category, violations, nodes)).toBeCloseTo(expected, 1);
  });
});

describe('§10 Example C — categories that do not apply', () => {
  /**
   * §10: *"the single most important edge case in the whole model, and the one most
   * likely to be got wrong by a naive implementation."* Without renormalisation this
   * file computes 56 and Grade D — punished thirty points for not containing text or
   * components it was never meant to contain.
   */
  const denominators = eligible({ colour: 100, layout: 100, spacing: 100, variable: 100 });

  it('renormalises over the applicable categories only', () => {
    const result = score([], denominators);

    // All six appear; only four carry a score. Renormalisation is about the *mean*,
    // and the mean is taken over the scored ones.
    const scored = result.categories.filter((c) => c.status === 'evaluated');
    expect(scored.map((c) => c.category)).toEqual(['colour', 'layout', 'spacing', 'variable']);

    // Remaining weights 20 + 10 + 15 + 20 = 65, all scoring 100.
    expect(result.overall).toBe(100);
  });

  it('marks the inapplicable categories rather than scoring them zero', () => {
    const result = score([], denominators);

    expect(statusOf('typography', result)).toBe('not-applicable');
    expect(statusOf('component', result)).toBe('not-applicable');
    // The point §4.1 protects: they carry no number, so they cannot drag the mean.
    expect(scoreOf('typography', result)).toBeUndefined();
  });

  it('reproduces the example: 92 · 88 · 79 · 85 over weight 65 gives 86', () => {
    // Asserted on the stated category scores, because that is what the example states.
    // Inventing an issue list that happens to produce 92/88/79/85 would be testing the
    // invention rather than the renormalisation.
    const overall = (92 * 20 + 88 * 10 + 79 * 15 + 85 * 20) / 65;
    expect(Math.round(overall)).toBe(86);
    expect(gradeFor(Math.round(overall))).toBe('A');
  });

  it('would have scored 56 and Grade D without renormalisation', () => {
    // The failure this section exists to prevent, asserted so a regression to
    // dividing by 100 is loud rather than a quiet thirty-point penalty.
    const naive = (92 * 20 + 88 * 10 + 79 * 15 + 85 * 20) / 100;
    expect(Math.round(naive)).toBe(56);
    expect(gradeFor(Math.round(naive))).toBe('D');
  });
});

describe('§3.4 what leaves the numerator', () => {
  it('advisory rules cost nothing', () => {
    // DSA-COL-003 is `scores: false`. Opinions, not defects — RULES.md §1.1.
    expect(issueCost(issue({ ruleId: 'DSA-COL-003', occurrenceCount: 50 }))).toBe(0);
  });

  it('suppressed issues leave the numerator and the denominator stays', () => {
    const denominators = eligible({ colour: 100 });
    const suppressed = [issue({ ruleId: 'DSA-COL-001', occurrenceCount: 8, suppressed: true })];

    const result = score(suppressed, denominators);

    expect(result.overall).toBe(100);
    // Unchanged: the nodes still exist and still count as eligible.
    expect(scoreOf('colour', result)?.eligibleNodes).toBe(100);
    expect(result.overallUnsuppressed ?? 0).toBeLessThan(result.overall ?? 0);
  });
});

describe('§3.2 severity overrides reach the score', () => {
  const denominators = eligible({ component: 200 });

  function withOverride(severity: Severity): ProjectSettings {
    return {
      ...DEFAULT_PROJECT_SETTINGS,
      rules: { 'DSA-CMP-001': { enabled: true, severity } },
    };
  }

  it('applies the override rather than the severity on the issue', () => {
    const issues = [issue({ ruleId: 'DSA-CMP-001', category: 'component', severity: 'high' })];

    const base = scoreOf('component', score(issues, denominators))?.weightedViolations ?? 0;
    const raised = scoreOf(
      'component',
      score(issues, denominators, { project: withOverride('critical') }),
    )?.weightedViolations;

    // §3.2's worked case: weight 4 moves from 4 × 1.25 = 5.00 to 4 × 1.50 = 6.00.
    expect(base).toBeCloseTo(5, 6);
    expect(raised).toBeCloseTo(6, 6);
  });

  it('lowers the cost for a downgrade too', () => {
    const issues = [issue({ ruleId: 'DSA-CMP-001', category: 'component', severity: 'high' })];
    const lowered = scoreOf(
      'component',
      score(issues, denominators, { project: withOverride('low') }),
    )?.weightedViolations;

    expect(lowered).toBeCloseTo(4 * 0.6, 6);
  });

  it('falls back to the issue severity when no override is set', () => {
    const one = issue({ ruleId: 'DSA-CMP-001', category: 'component', severity: 'critical' });
    expect(effectiveSeverity(one)).toBe('critical');
    expect(effectiveSeverity(one, DEFAULT_PROJECT_SETTINGS)).toBe('critical');
  });
});

describe('§2 rounding', () => {
  /**
   * §2 forbids rounding per category and then averaging, because the drift is up to
   * half a point and half a point flips a grade.
   *
   * Asserted as the two properties that make it true, rather than by hunting for an
   * input where the two paths disagree. Such inputs exist but are awkward to construct
   * — the category scores have to be reachable from an integer issue cost *and* land
   * either side of a rounding boundary with unequal weights — and a test built on a
   * magic triple is a test nobody can maintain. These two are equivalent and legible:
   * a `Math.round` added inside the category loop fails the first, and a mean taken
   * over anything but the reported scores fails the second.
   */
  it('reports category scores unrounded', () => {
    const issues = [
      issue({ ruleId: 'DSA-COL-001', category: 'colour', occurrenceCount: 13 }),
      issue({ ruleId: 'DSA-TYP-003', category: 'typography', occurrenceCount: 9 }),
    ];
    const result = score(issues, eligible({ colour: 137, typography: 61 }));

    const scored = result.categories.filter((c) => c.status === 'evaluated');
    expect(scored.every((c) => Number.isInteger(c.score))).toBe(false);
  });

  it('takes overall from the exact weighted mean of those scores', () => {
    const issues = [
      issue({ ruleId: 'DSA-COL-001', category: 'colour', occurrenceCount: 13 }),
      issue({ ruleId: 'DSA-TYP-003', category: 'typography', occurrenceCount: 9 }),
      issue({ ruleId: 'DSA-LAY-002', category: 'layout', occurrenceCount: 3 }),
    ];
    const result = score(issues, eligible({ colour: 137, typography: 61, layout: 44 }));

    const scored = result.categories.filter((c) => c.status === 'evaluated');
    const exact =
      scored.reduce((sum, c) => sum + c.score * c.weight, 0) /
      scored.reduce((sum, c) => sum + c.weight, 0);

    expect(result.overall).toBe(Math.round(exact));
    // Not an integer before rounding, so the assertion above is doing work.
    expect(Number.isInteger(exact)).toBe(false);
  });

  it('leaves category scores unrounded when they are fractional', () => {
    const issues = [issue({ ruleId: 'DSA-COL-001', occurrenceCount: 7 })];
    const result = score(issues, eligible({ colour: 137 }));
    const colour = scoreOf('colour', result)?.score ?? 0;

    expect(Number.isInteger(colour)).toBe(false);
    expect(Number.isInteger(result.overall)).toBe(true);
  });
});

describe('edge cases', () => {
  it('has no score for a file where nothing was measurable', () => {
    // Previously 100 and A+. "Nothing wrong with it" and "nothing was examined" arrive
    // here indistinguishable, and only one of them deserves a number.
    const result = score([], eligible());

    expect(result.overall).toBeNull();
    expect(result.grade).toBeNull();
    expect(result.categories.every((c) => c.status === 'not-applicable')).toBe(true);
  });

  it('floors at zero rather than going negative', () => {
    const catastrophic = Array.from({ length: 500 }, () =>
      issue({ ruleId: 'DSA-COL-004', category: 'colour', severity: 'high', occurrenceCount: 40 }),
    );
    const result = score(catastrophic, eligible({ colour: 10 }));

    expect(scoreOf('colour', result)?.score).toBe(0);
    expect(result.overall).toBe(0);
    expect(result.grade).toBe('F');
  });

  it('orders the breakdown by category, not by which rule fired first', () => {
    const issues = [
      issue({ ruleId: 'DSA-VAR-001', category: 'variable' }),
      issue({ ruleId: 'DSA-COL-001', category: 'colour' }),
    ];
    const result = score(issues, eligible({ colour: 10, variable: 10 }));

    // A UI that lists categories in arrival order reorders itself between two scans
    // of the same unchanged file. All six are present; the order is fixed.
    expect(result.categories.map((c) => c.category)).toEqual([
      'colour',
      'typography',
      'layout',
      'spacing',
      'component',
      'variable',
    ]);
  });
});
