import { describe, expect, it } from 'vitest';
import {
  ALL_CATEGORIES,
  type EligibleNodeCounts,
  type Issue,
  type RuleCategory,
  type RuleId,
} from '../../types/index';
import { coverageOf, score } from './score';
import { recommend } from './recommend';

/**
 * Audit coverage — the fix for `98 · A+`, 12 August 2026.
 *
 * A real Community design system reported **98, Grade A+** having audited one category
 * of six. The scoring engine saw five categories with eligible nodes and zero
 * violations and concluded they were perfect. Nothing was wrong with the arithmetic;
 * it was answering a question nobody had asked it to distinguish.
 *
 * > **`not evaluated` ≠ `100`. `failed` ≠ `passed`.**
 *
 * These are mostly *metamorphic* tests — they compare two runs rather than pin one
 * number — because the invariant that matters is a relationship: adding an
 * unevaluated category must never make a file look healthier. A fixture asserting
 * "overall is 90" would still pass if the whole model regressed around it.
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

const only = (...categories: RuleCategory[]): ReadonlySet<RuleCategory> => new Set(categories);
const all = (): ReadonlySet<RuleCategory> => new Set(ALL_CATEGORIES);

/** The shape of the file that produced the bug: every category has nodes, one analyser. */
const REAL_FILE = eligible({
  colour: 4_000,
  typography: 1_500,
  layout: 2_000,
  spacing: 1_200,
  component: 400,
  variable: 5_000,
});

const COLOUR_ISSUES = [issue({ ruleId: 'DSA-COL-001', category: 'colour', occurrenceCount: 682 })];

const statusOf = (result: ReturnType<typeof score>, category: RuleCategory) =>
  result.categories.find((one) => one.category === category)?.status;

describe('the defect, reproduced and fixed', () => {
  it('does not report five unaudited categories as perfect', () => {
    const result = score(COLOUR_ISSUES, REAL_FILE, { evaluated: only('colour') });

    for (const category of ALL_CATEGORIES) {
      if (category === 'colour') continue;
      expect(statusOf(result, category)).toBe('not-evaluated');
    }
  });

  it('withholds the letter grade while coverage is incomplete', () => {
    // The screenshot problem. A number is defensible on partial coverage; a letter is
    // a verdict on the whole system.
    const result = score(COLOUR_ISSUES, REAL_FILE, { evaluated: only('colour') });

    expect(result.grade).toBeNull();
    expect(result.coverage.complete).toBe(false);
    expect(result.coverage.evaluated).toBe(1);
    expect(result.coverage.configured).toBe(6);
  });

  it('reports the colour score itself, undiluted', () => {
    // The number survives — it is an honest mean of what ran. Only the coverage claim
    // around it changed.
    const partial = score(COLOUR_ISSUES, REAL_FILE, { evaluated: only('colour') });
    const colour = partial.categories.find((c) => c.category === 'colour');

    expect(colour?.status).toBe('evaluated');
    expect(partial.overall).toBe(colour?.status === 'evaluated' ? Math.round(colour.score) : -1);
  });

  it('gives a grade once every category is evaluated', () => {
    const complete = score(COLOUR_ISSUES, REAL_FILE, { evaluated: all() });

    expect(complete.coverage.complete).toBe(true);
    expect(complete.grade).not.toBeNull();
  });
});

describe('metamorphic invariants — the ones M5 must not break', () => {
  const base = score(COLOUR_ISSUES, eligible({ colour: 4_000 }), { evaluated: only('colour') });

  it('adding five not-evaluated categories does not raise the score', () => {
    // The exact regression. Five categories with nodes and no analyser used to add
    // five 100s to the mean and lift 90 to 98.
    const withOthers = score(COLOUR_ISSUES, REAL_FILE, { evaluated: only('colour') });

    expect(withOthers.overall).toBe(base.overall);
  });

  it('turning an evaluated category into failed does not make the file look healthier', () => {
    const healthy = score(COLOUR_ISSUES, REAL_FILE, { evaluated: all() });
    const broken = score(COLOUR_ISSUES, REAL_FILE, {
      evaluated: only('colour', 'typography', 'layout', 'spacing', 'component'),
      failed: only('variable'),
    });

    expect(broken.overall ?? 0).toBeLessThanOrEqual(healthy.overall ?? 0);
    // And it must not vanish into a clean audit either.
    expect(statusOf(broken, 'variable')).toBe('failed');
    expect(broken.grade).toBeNull();
  });

  it('a failed analyser cannot improve the score by disappearing', () => {
    // Both runs evaluate colour. The second additionally *fails* typography, which
    // would have scored 100. If failure were treated as absence-from-the-mean in a way
    // that flattered the file, this would rise.
    const one = score(COLOUR_ISSUES, REAL_FILE, { evaluated: only('colour') });
    const two = score(COLOUR_ISSUES, REAL_FILE, {
      evaluated: only('colour'),
      failed: only('typography'),
    });

    expect(two.overall).toBe(one.overall);
    expect(two.coverage.failed).toBe(1);
  });

  it('activating a category at 100 follows the documented mean', () => {
    // Not "must not change" — §2's formula says a 100 raises a mean below 100, and it
    // should. What matters is that it does so *because it was measured*.
    const before = score(COLOUR_ISSUES, REAL_FILE, { evaluated: only('colour') });
    const after = score(COLOUR_ISSUES, REAL_FILE, { evaluated: only('colour', 'typography') });

    expect(after.overall ?? 0).toBeGreaterThan(before.overall ?? 0);
    expect(after.coverage.evaluated).toBe(2);
  });

  it('activating a category at 0 lowers the score', () => {
    const ruined = [
      ...COLOUR_ISSUES,
      ...Array.from({ length: 400 }, () =>
        issue({ ruleId: 'DSA-TYP-001', category: 'typography', severity: 'high' }),
      ),
    ];

    const before = score(ruined, REAL_FILE, { evaluated: only('colour') });
    const after = score(ruined, REAL_FILE, { evaluated: only('colour', 'typography') });

    expect(after.overall ?? 100).toBeLessThan(before.overall ?? 100);
  });

  it('is monotonic as M5 lands one analyser at a time', () => {
    // The progression the model has to survive without another rewrite.
    const order: RuleCategory[] = [
      'colour',
      'typography',
      'layout',
      'spacing',
      'component',
      'variable',
    ];

    let previous = 0;
    for (let n = 1; n <= order.length; n += 1) {
      const result = score(COLOUR_ISSUES, REAL_FILE, { evaluated: new Set(order.slice(0, n)) });

      expect(result.coverage.evaluated).toBe(n);
      expect(result.coverage.notEvaluated).toBe(order.length - n);
      expect(result.coverage.complete).toBe(n === order.length);
      expect(result.grade === null).toBe(n !== order.length);

      // Coverage only ever grows. A category cannot un-evaluate itself.
      expect(result.coverage.evaluated).toBeGreaterThan(previous);
      previous = result.coverage.evaluated;
    }
  });
});

describe('scores that must remain possible', () => {
  it('0 survives as a legitimate evaluated score', () => {
    const catastrophic = Array.from({ length: 900 }, () =>
      issue({ ruleId: 'DSA-COL-004', category: 'colour', severity: 'high', occurrenceCount: 60 }),
    );
    const result = score(catastrophic, eligible({ colour: 10 }), { evaluated: only('colour') });

    expect(result.overall).toBe(0);
    expect(statusOf(result, 'colour')).toBe('evaluated');
  });

  it('100 survives when it is genuinely earned', () => {
    const result = score([], REAL_FILE, { evaluated: all() });

    expect(result.overall).toBe(100);
    expect(result.grade).toBe('A+');
    expect(result.coverage.complete).toBe(true);
  });

  it('never produces NaN or Infinity', () => {
    for (const nodes of [eligible(), eligible({ colour: 1 }), REAL_FILE]) {
      for (const evaluated of [only(), only('colour'), all()]) {
        const result = score(COLOUR_ISSUES, nodes, { evaluated });
        if (result.overall === null) continue;
        expect(Number.isFinite(result.overall)).toBe(true);
        expect(result.overall).toBeGreaterThanOrEqual(0);
        expect(result.overall).toBeLessThanOrEqual(100);
      }
    }
  });
});

describe('coverage counting', () => {
  it('counts each status exactly once', () => {
    const result = score(COLOUR_ISSUES, eligible({ colour: 100, typography: 0, layout: 50 }), {
      evaluated: only('colour', 'typography'),
      failed: only('layout'),
    });
    const { coverage } = result;

    expect(
      coverage.evaluated + coverage.notApplicable + coverage.notEvaluated + coverage.failed,
    ).toBe(coverage.configured);
  });

  it('does not count not-applicable against completeness', () => {
    // The analyser ran and answered honestly. Only absence and failure leave a gap.
    const result = score([], eligible({ colour: 100 }), { evaluated: all() });

    expect(result.coverage.notApplicable).toBe(5);
    expect(result.coverage.complete).toBe(true);
    expect(result.grade).not.toBeNull();
  });

  it('is derived from outcomes, never from the number of findings', () => {
    // A clean category is fully evaluated. Counting findings would make a healthy file
    // look unaudited, which is the same class of error in the opposite direction.
    const clean = score([], REAL_FILE, { evaluated: all() });
    expect(clean.coverage.evaluated).toBe(6);
    expect(coverageOf(clean.categories).evaluated).toBe(6);
  });
});

describe('recommendations use the corrected model', () => {
  it('estimates against evaluated categories only', () => {
    // The real file showed "+1 points" for a finding on 682 layers, because the gain
    // was diluted across five categories nobody audited. With only colour in the mean,
    // the same fix is worth what it is actually worth.
    const diluted = recommend(COLOUR_ISSUES, REAL_FILE, {
      evaluated: new Set(ALL_CATEGORIES),
    });
    const honest = recommend(COLOUR_ISSUES, REAL_FILE, { evaluated: only('colour') });

    expect(honest[0]?.estimatedScoreGain ?? 0).toBeGreaterThan(diluted[0]?.estimatedScoreGain ?? 0);
  });

  it('recommends nothing when nothing was evaluated', () => {
    // No baseline means no gain to promise. Inventing one would be the same fabrication
    // the category model exists to prevent.
    expect(recommend(COLOUR_ISSUES, REAL_FILE, { evaluated: only() })).toEqual([]);
  });
});
