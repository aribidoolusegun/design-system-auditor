import { describe, expect, it } from 'vitest';
import {
  canonicalKey,
  comparisonBucket,
  deltaE2000,
  deriveThresholds,
  parseCanonicalKey,
  quantise,
  toLab,
} from './colour';

/**
 * Colour maths, asserted against `COLOUR_SIMILARITY.md`.
 *
 * **Every number here is copied from the specification, not from the implementation.**
 * §4.4 says of its LAB table: "These are the M3 unit-test fixtures." §5 and §10 give
 * twelve ΔE₀₀ values. So a change to the conversion or the metric fails against the
 * document that chose it, rather than against whatever the code happened to produce.
 */

/** A hex string as the 8-bit triple the converters take. */
function rgb(hex: string): { r: number; g: number; b: number } {
  const parsed = parseCanonicalKey(`${hex}FF`);
  if (parsed === null) throw new Error(`unparseable: ${hex}`);
  return { r: parsed.r, g: parsed.g, b: parsed.b };
}

const lab = (hex: string) => toLab(rgb(hex));
const de = (one: string, two: string): number => deltaE2000(lab(one), lab(two));

/** Figma-shaped 0–1 floats from an 8-bit triple. */
const float = (r: number, g: number, b: number, a = 1) => ({
  r: r / 255,
  g: g / 255,
  b: b / 255,
  a,
});

describe('§2.2 quantisation', () => {
  it('collapses representation noise to one value', () => {
    // §2.1's own example: the same `#1A1A1A` arrives with different float tails
    // depending on how it was created, imported or interpolated. Comparing raw floats
    // would split one design decision into several colours.
    const a = canonicalKey({
      r: 0.10196078431372549,
      g: 0.10196078431372549,
      b: 0.1019607843,
      a: 1,
    });
    const b = canonicalKey({ r: 0.10196078568696976, g: 0.1019607, b: 0.101960786, a: 1 });

    expect(a).toBe('#1A1A1AFF');
    expect(b).toBe(a);
  });

  it('rounds half up', () => {
    // 0.5/255 exactly. Round-half-down would give 0 and shift every mid value.
    expect(quantise({ r: 0.5 / 255, g: 0, b: 0, a: 1 }).r).toBe(1);
  });

  it('quantises opacity to two decimal places', () => {
    expect(quantise({ r: 0, g: 0, b: 0, a: 0.666 }).a).toBe(0.67);
    expect(quantise({ r: 0, g: 0, b: 0, a: 0.664 }).a).toBe(0.66);
  });

  it('clamps values outside 0–1 rather than producing invalid hex', () => {
    // Figma floats can arrive marginally out of range after interpolation. A channel of
    // 256 would produce a seven-character hex string and a key that parses as garbage.
    expect(canonicalKey({ r: 1.0001, g: -0.0001, b: 0.5, a: 2 })).toBe('#FF0080FF');
  });

  it('treats a non-finite channel as zero rather than emitting NaN', () => {
    expect(canonicalKey({ r: Number.NaN, g: 0, b: 0, a: 1 })).toBe('#000000FF');
  });
});

describe('§2.4 canonical form', () => {
  it('matches the three examples in the specification', () => {
    expect(canonicalKey(float(0x1a, 0x1a, 0x1a))).toBe('#1A1A1AFF');
    expect(canonicalKey(float(0xff, 0, 0, 0.5))).toBe('#FF000080');
    expect(canonicalKey(float(0xff, 0, 0), 'MULTIPLY')).toBe('#FF0000FF@MULTIPLY');
  });

  it('always writes alpha', () => {
    // An optional suffix would make `#FF0000` and `#FF0000FF` two keys for one colour —
    // the exact class of bug the canonical form exists to prevent.
    expect(canonicalKey(float(0xff, 0, 0))).toHaveLength(9);
  });

  it('omits the blend suffix only for NORMAL', () => {
    expect(canonicalKey(float(0, 0, 0), 'NORMAL')).toBe('#000000FF');
    expect(canonicalKey(float(0, 0, 0), 'SCREEN')).toBe('#000000FF@SCREEN');
  });

  it('does not collide a blended colour with a plain one', () => {
    expect(canonicalKey(float(0xff, 0, 0), 'MULTIPLY')).not.toBe(canonicalKey(float(0xff, 0, 0)));
  });

  it('round-trips through parseCanonicalKey', () => {
    for (const key of ['#1A1A1AFF', '#FF000080', '#FF0000FF@MULTIPLY', '#00000000']) {
      const parsed = parseCanonicalKey(key);
      expect(parsed).not.toBeNull();
      expect(
        canonicalKey(
          float(parsed?.r ?? 0, parsed?.g ?? 0, parsed?.b ?? 0, parsed?.a ?? 0),
          parsed?.blendMode,
        ),
      ).toBe(key);
    }
  });

  it('returns null for a malformed key rather than throwing', () => {
    // A malformed key can only come from corrupt persisted data. A suppression record
    // from a future schema should be ignored, not crash a scan.
    for (const bad of ['', '#FFF', '#GGGGGGGG', 'FF0000FF', '#FF0000', '#FF0000FF@']) {
      expect(parseCanonicalKey(bad)).toBeNull();
    }
  });
});

describe('§3.1 comparison buckets', () => {
  it('separates the same colour at different opacities', () => {
    // Not a near-duplicate pair awaiting consolidation — a fill and its subdued
    // companion. Merging them would be a confident error.
    expect(comparisonBucket(float(0xff, 0, 0, 0.2))).not.toBe(
      comparisonBucket(float(0xff, 0, 0, 1)),
    );
  });

  it('separates blend modes', () => {
    expect(comparisonBucket(float(0xff, 0, 0), 'MULTIPLY')).not.toBe(
      comparisonBucket(float(0xff, 0, 0)),
    );
  });

  it('groups different colours at the same opacity and blend mode', () => {
    expect(comparisonBucket(float(0xff, 0, 0, 0.5))).toBe(comparisonBucket(float(0, 0xff, 0, 0.5)));
  });
});

describe('§4.4 L*a*b* reference values', () => {
  // "These are the M3 unit-test fixtures." — §4.4
  const table: readonly [string, number, number, number][] = [
    ['#FFFFFF', 100.0, 0.0, 0.0],
    ['#1A1A1A', 9.263, 0.0, 0.0],
    ['#E5484D', 53.85, 60.597, 32.227],
    ['#0A7AFF', 53.168, 22.768, -73.422],
    ['#30A46C', 60.123, -45.306, 20.011],
  ];

  it.each(table)('%s', (hex, l, a, b) => {
    const got = lab(hex);
    expect(got.l).toBeCloseTo(l, 3);
    expect(got.a).toBeCloseTo(a, 3);
    expect(got.b).toBeCloseTo(b, 3);
  });

  it('does not produce negative zero for a neutral', () => {
    // `(-0).toFixed(3)` is "-0.000", which is wrong in a UI and unequal to 0 under
    // Object.is.
    expect(Object.is(lab('#808080').a, -0)).toBe(false);
  });

  it('applies the inverse EOTF rather than treating sRGB as linear', () => {
    // Mid grey. Skipping the gamma decode would put L* near 50 instead of 53.6 — the
    // error compresses the dark end, which is exactly where a design system's greys
    // live, so the rule would be least accurate on the most-duplicated colours.
    expect(lab('#808080').l).toBeCloseTo(53.585, 2);
  });
});

describe('§5 and §10 CIEDE2000 reference values', () => {
  const table: readonly [string, string, number][] = [
    ['#1A1A1A', '#1B1B1B', 0.314], // §10.1
    ['#0A7AFF', '#0B7BFE', 0.393], // §10.2
    ['#0000FF', '#0000F0', 1.911], // §10.3 — CIE76 would say 6.382 and report nothing
    ['#00FF00', '#00F000', 3.166], // §10.4 — same RGB distance, 1.66× the perception
    ['#808080', '#888888', 2.947], // §5.2
    ['#30A46C', '#46A758', 5.528], // §6.2 — must never cluster
    ['#F5F5F5', '#EDEDED', 1.666], // §7.3 ramp
    ['#EDEDED', '#E5E5E5', 1.72],
    ['#E5E5E5', '#DDDDDD', 1.778],
    ['#DDDDDD', '#D5D5D5', 1.84],
    ['#D5D5D5', '#CDCDCD', 1.906],
    ['#F5F5F5', '#CDCDCD', 8.898], // §10.8 — the ramp's end-to-end diameter
  ];

  it.each(table)('%s → %s', (one, two, expected) => {
    expect(de(one, two)).toBeCloseTo(expected, 3);
  });

  it('is symmetric', () => {
    expect(de('#0000FF', '#0000F0')).toBeCloseTo(de('#0000F0', '#0000FF'), 12);
  });

  it('is zero for identical colours', () => {
    expect(de('#E5484D', '#E5484D')).toBe(0);
  });

  it('handles the neutral axis without producing NaN', () => {
    /*
     * Both colours have a* = b* = 0, so C′₁·C′₂ = 0 and the hue terms are `0/0` in a
     * naive transcription. NaN comparisons are silently false, so the rule would report
     * nothing and look like it was working.
     *
     * **Honest note on what protects this.** The two explicit `c1Prime * c2Prime === 0`
     * branches in `deltaE2000` are defensive and, in this implementation, unobservable:
     * `Math.atan2(0, 0)` is `0` in JavaScript rather than NaN, and `ΔH′` carries a
     * `2·√(C′₁·C′₂)` factor that is zero on the neutral axis regardless of the hue term.
     * Removing either branch leaves every assertion here passing. They are kept because
     * the published formulation has them and a future refactor of the hue helper could
     * make them load-bearing — but this test verifies the *property*, not those branches.
     */
    expect(Number.isFinite(de('#000000', '#FFFFFF'))).toBe(true);
    expect(Number.isFinite(de('#808080', '#818181'))).toBe(true);
    expect(Number.isFinite(deltaE2000({ l: 50, a: 0, b: 0 }, { l: 50, a: 30, b: 40 }))).toBe(true);
    expect(Number.isFinite(deltaE2000({ l: 0, a: 0, b: 0 }, { l: 0, a: 0, b: 0 }))).toBe(true);
  });

  it('is symmetric across the hue discontinuity', () => {
    // Two points straddling hue 0° — a* positive, b* either side of zero, so h′ is about
    // 357° and 3°. The wrap is the one place an asymmetric implementation hides:
    // `h2 - h1 + 360` and `h1 - h2 + 360` are not the same expression.
    const below = { l: 50, a: 20, b: -1 };
    const above = { l: 50, a: 20, b: 1 };

    expect(deltaE2000(below, above)).toBeCloseTo(deltaE2000(above, below), 12);
  });

  it('measures a hue-straddling pair as close, not as a full circle apart', () => {
    /*
     * The pair above is 6° apart in hue, not 354°.
     *
     * **Honest note: the wrap in `deltaH` cannot be observed through the result, and
     * neither can the two `c1Prime * c2Prime === 0` guards.** Three reasons, and they are
     * worth writing down because a reader will otherwise assume these tests cover code
     * they do not:
     *
     * 1. `ΔH′ = 2·√(C′₁C′₂)·sin(Δh/2)`, and `sin((360−x)/2) = sin(180 − x/2) = sin(x/2)`.
     *    Wrapping therefore changes only the **sign** of `ΔH′`, never its magnitude.
     * 2. The sign reaches the result solely through the `R_T·termC·termH` cross term, and
     *    `R_T` is `−R_C·sin(2Δθ)` with `Δθ = 30·exp(−((h̄−275)/25)²)`. Near hue 0° — which
     *    is exactly where the wrap applies — that exponential is effectively zero.
     * 3. On the neutral axis `Math.atan2(0, 0)` is `0` in JavaScript rather than NaN, and
     *    the `2·√(C′₁C′₂)` factor is zero regardless of the hue term.
     *
     * All three branches are kept because the published formulation has them and a
     * refactor of the hue helper could make them load-bearing. Removing any one of them
     * leaves this whole file green, and saying otherwise would be claiming coverage this
     * suite does not have.
     */
    const distance = deltaE2000({ l: 50, a: 20, b: -1 }, { l: 50, a: 20, b: 1 });

    expect(distance).toBeLessThan(2);
    expect(distance).toBeGreaterThan(0);
  });

  it('exceeds CIE76 for some pairs, so no tighter grid bound is safe', () => {
    /*
     * §9.3: ΔE₀₀ exceeds CIE76 in about 1.4% of pairs because of the R_T rotation, so
     * the relationship is not one-directional and no tighter grid bound is provable.
     *
     * Searched rather than asserted on a hand-picked pair. A literal pair is a guess
     * about where the effect lives; a sweep proves the effect exists, which is the claim
     * the grid edge rests on.
     */
    let found = 0;

    for (let r = 0; r < 256 && found === 0; r += 5) {
      for (let g = 0; g < 256 && found === 0; g += 7) {
        for (let b = 0; b < 256; b += 11) {
          const one = toLab({ r, g, b });
          const two = toLab({ r: Math.min(255, r + 9), g, b });
          const cie76 = Math.hypot(two.l - one.l, two.a - one.a, two.b - one.b);
          if (deltaE2000(one, two) > cie76) {
            found += 1;
            break;
          }
        }
      }
    }

    expect(found).toBeGreaterThan(0);
  });
});

describe('§9.2 the L* pruning bound holds', () => {
  it('never rejects a pair that is actually within the threshold', () => {
    /*
     * §9.2 states this as a proof, not a heuristic: S_L ≤ 1.7472, so
     * |ΔL*| > 1.75·T ⟹ ΔE₀₀ > T. The clustering stage relies on it to skip pairs
     * without measuring them, and a violation would be a *false negative* — the rule
     * silently under-reporting, which is the failure mode the whole document is
     * organised around.
     *
     * Swept deterministically rather than randomly: a flaky proof test is worse than
     * none, because it gets retried until it passes.
     */
    const T = 2.0;
    const bound = 1.75 * T;
    let checked = 0;

    for (let r = 0; r < 256; r += 17) {
      for (let g = 0; g < 256; g += 31) {
        for (let b = 0; b < 256; b += 43) {
          const one = toLab({ r, g, b });
          for (const delta of [1, 2, 4, 8, 16]) {
            const two = toLab({
              r: Math.min(255, r + delta),
              g: Math.min(255, g + delta),
              b: Math.min(255, b + delta),
            });
            checked += 1;
            if (Math.abs(two.l - one.l) > bound) {
              expect(deltaE2000(one, two)).toBeGreaterThan(T);
            }
          }
        }
      }
    }

    expect(checked).toBeGreaterThan(1000);
  });
});

describe('§6.3 derived thresholds', () => {
  it('derives every threshold from the one the user sets', () => {
    expect(deriveThresholds(2)).toEqual({
      t: 2,
      diameter: 6,
      nearest: 5,
      grid: 16,
      lightness: 3.5,
    });
  });

  it('floors the nearest-variable radius at 5', () => {
    // `max(2 × T, 5.0)`. At the minimum threshold of 0.5 a doubled radius would be 1.0,
    // which is below the just-noticeable difference — DSA-VAR-002 would suggest nothing.
    expect(deriveThresholds(0.5).nearest).toBe(5);
    expect(deriveThresholds(4).nearest).toBe(8);
  });

  it('keeps the grid edge above the observed CIE76 ratio of 7', () => {
    // §9.3. `ARCHITECTURE.md` §6.3 specified an edge of T, which is unsound and would
    // have shipped as a silent under-report in the saturated blue region.
    for (const t of [0.5, 2, 10]) {
      expect(deriveThresholds(t).grid / t).toBeGreaterThan(7);
    }
  });
});
