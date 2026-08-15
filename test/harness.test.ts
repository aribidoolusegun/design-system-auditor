import { describe, expect, it } from 'vitest';
import { score } from '../src/analysis/index';
import { ALL_CATEGORIES } from '../src/types/index';
import type { EligibleNodeCounts } from '../src/types/index';
import { loadFixture } from './fixtures';
import { forAll } from './property';

/**
 * The test infrastructure itself — M1_PLAN.md W7 tasks 7.4 and 7.6.
 *
 * Split out of the scoring suite at M3. These assert that the fixture loader and the
 * property runner behave, which is a different subject from whether the score is
 * right, and mixing the two meant a broken loader looked like a broken formula.
 */

describe('fixture loader — W7 task 7.4', () => {
  /** The acceptance criterion: load and assert in under five lines. */
  it('loads a JSON fixture', () => {
    const snapshot = loadFixture<{ nodes: unknown[]; eligibleNodes: EligibleNodeCounts }>(
      'snapshots/empty.json',
    );
    expect(snapshot.nodes).toHaveLength(0);
    expect(score([], snapshot.eligibleNodes, { evaluated: new Set(ALL_CATEGORIES) }).overall).toBe(
      null,
    );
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
});
