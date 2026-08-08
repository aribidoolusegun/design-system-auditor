/**
 * A small seeded generator for property tests.
 *
 * **Why not `fast-check`.** It was removed from this project as an unjustified
 * dependency, and re-adding it for one property would be reversing that on weaker
 * grounds than it was decided. Its real advantage is shrinking, and the
 * `HEALTH_SCORE.md` §11 invariants are simple enough that the failing input is
 * legible without it — a counterexample here is a handful of integers.
 *
 * The trade-off is stated rather than hidden: **when property tests multiply at
 * M3**, where the real scorer and the colour metric land, shrinking starts to pay
 * for itself and `fast-check` becomes the right call. This is deliberately not a
 * general-purpose framework, so replacing it is cheap.
 *
 * Deterministic by construction: every run uses the same seed sequence, so a
 * failure reproduces exactly rather than "sometimes".
 */

/** mulberry32 — small, fast, and good enough for generating test inputs. */
export function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Random {
  int(min: number, max: number): number;
  pick<T>(values: readonly T[]): T;
  bool(probabilityTrue?: number): boolean;
}

function randomFrom(next: () => number): Random {
  return {
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    pick: (values) => {
      // `next()` is strictly below 1, so the index is always in range. The guard
      // is for `noUncheckedIndexedAccess` and for the empty case, which would
      // otherwise return undefined and fail somewhere unrelated.
      const value = values[Math.floor(next() * values.length)];
      if (value === undefined) throw new Error('pick() needs a non-empty array');
      return value;
    },
    bool: (probabilityTrue = 0.5) => next() < probabilityTrue,
  };
}

export interface PropertyFailure<T> {
  readonly seed: number;
  readonly iteration: number;
  readonly input: T;
  readonly error: unknown;
}

/**
 * Runs `check` against `runs` generated inputs and throws on the first failure,
 * naming the seed and the input so it can be reproduced exactly.
 */
export function forAll<T>(
  options: { readonly runs?: number; readonly seed?: number },
  generate: (random: Random, iteration: number) => T,
  check: (input: T) => void,
): void {
  const runs = options.runs ?? 100;
  const baseSeed = options.seed ?? 0x5eed;

  for (let iteration = 0; iteration < runs; iteration += 1) {
    // A fresh generator per iteration, seeded from the base. One shared stream
    // would mean changing the number of runs changes every input after the
    // first, so a failure at run 60 would not reproduce with `runs: 61`.
    const random = randomFrom(seeded(baseSeed + iteration));
    const input = generate(random, iteration);

    try {
      check(input);
    } catch (error) {
      const failure: PropertyFailure<T> = { seed: baseSeed + iteration, iteration, input, error };
      throw new Error(
        `Property failed on iteration ${String(iteration)} (seed ${String(failure.seed)}).\n` +
          `Input: ${JSON.stringify(input)}\n` +
          `Cause: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
  }
}
