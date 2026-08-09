/**
 * Colour: canonicalisation, L\*a\*b\* conversion, CIEDE2000 — `COLOUR_SIMILARITY.md`.
 *
 * **The single owner.** `DATA_MODEL.md` §2 requires exactly one implementation of
 * colour normalisation, because a second one is how `#FF0000` and `#ff0000` end up
 * with two fingerprints and a suppression silently stops matching. Nothing else in
 * the codebase may quantise a colour or build a canonical key.
 *
 * **Amendment to `COLOUR_SIMILARITY.md` §2.2.** That section said quantisation
 * happens "at collection time in `main/`… analysers never see raw floats". It cannot:
 * `ARCHITECTURE.md` §3 and `DATA_MODEL.md` §2 both state that the collector
 * deliberately does *not* normalise colour, precisely so that canonicalisation has one
 * owner rather than two. The collector stores Figma's raw 0–1 floats and this module
 * quantises. The observable behaviour §2.2 wanted — analysers never *compare* raw
 * floats — holds, because comparison only ever happens through {@link canonicalKey}.
 *
 * **In `utils/` rather than `analysis/`** because `main/` may eventually need the same
 * canonical form for a fix preview, and `utils/` is the one layer both may import.
 * It has no environment dependency of any kind.
 */

/** Figma's paint colour, as the snapshot carries it: 0–1 floats, alpha separate. */
export interface Rgba {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

/** 8-bit sRGB plus quantised alpha and blend mode — the identity in §2.3. */
export interface QuantisedColour {
  /** 0–255. */
  readonly r: number;
  readonly g: number;
  readonly b: number;
  /** 0–1, two decimal places. */
  readonly a: number;
  /** `'NORMAL'` when absent from the source. */
  readonly blendMode: string;
}

export interface Lab {
  readonly l: number;
  readonly a: number;
  readonly b: number;
}

const NORMAL = 'NORMAL';

/**
 * Round half up to 8 bits.
 *
 * `Math.round` is round-half-up for positive numbers, which is what §2.2 specifies.
 * Clamped because Figma floats can arrive marginally outside 0–1 after interpolation,
 * and a channel of 256 would produce a seven-character hex string.
 */
function to8Bit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(255, Math.max(0, Math.round(value * 255)));
}

/** Two decimal places — the precision Figma's own UI exposes for paint opacity. */
function toPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, Math.round(value * 100) / 100));
}

export function quantise(colour: Rgba, blendMode: string = NORMAL): QuantisedColour {
  return {
    r: to8Bit(colour.r),
    g: to8Bit(colour.g),
    b: to8Bit(colour.b),
    a: toPercent(colour.a),
    blendMode: blendMode === '' ? NORMAL : blendMode,
  };
}

const hex2 = (value: number): string => value.toString(16).toUpperCase().padStart(2, '0');

/**
 * `#RRGGBBAA[@BLENDMODE]` — §2.4.
 *
 * Alpha is **always written**, even at `FF`. An optional suffix would make `#FF0000`
 * and `#FF0000FF` two keys for one colour, which is the exact class of bug this
 * function exists to prevent.
 *
 * The blend-mode suffix appears only when it is not `NORMAL`, so the common case
 * stays readable — and a `MULTIPLY` red is genuinely not interchangeable with a
 * `NORMAL` one, so it must not collide.
 */
export function canonicalKey(colour: Rgba, blendMode: string = NORMAL): string {
  const q = quantise(colour, blendMode);
  const suffix = q.blendMode === NORMAL ? '' : `@${q.blendMode}`;
  return `#${hex2(q.r)}${hex2(q.g)}${hex2(q.b)}${hex2(Math.round(q.a * 255))}${suffix}`;
}

/**
 * The alpha/blend bucket a colour compares within — §3.1.
 *
 * Two colours are candidates for clustering only when this matches. `#FF0000` at 20%
 * and at 100% are not a near-duplicate pair awaiting consolidation; they are a fill
 * and its subdued companion, and merging them would be a confident error.
 */
export function comparisonBucket(colour: Rgba, blendMode: string = NORMAL): string {
  const q = quantise(colour, blendMode);
  return `${String(Math.round(q.a * 255))}|${q.blendMode}`;
}

/**
 * Parses a canonical key back to its parts.
 *
 * Needed because the palette keys by canonical string and the cluster stage then has
 * to convert; carrying the `Rgba` alongside would mean two representations that can
 * disagree. Returns `null` rather than throwing — a malformed key can only come from
 * corrupt persisted data, and a suppression record from a future schema should be
 * ignored rather than crash a scan.
 */
export function parseCanonicalKey(key: string): QuantisedColour | null {
  const match = /^#([0-9A-F]{8})(?:@([A-Z_]+))?$/u.exec(key);
  const digits = match?.[1];
  if (digits === undefined) return null;

  const byte = (offset: number): number => Number.parseInt(digits.slice(offset, offset + 2), 16);

  return {
    r: byte(0),
    g: byte(2),
    b: byte(4),
    a: Math.round((byte(6) / 255) * 100) / 100,
    blendMode: match?.[2] ?? NORMAL,
  };
}

// ── Conversion · §4 ─────────────────────────────────────────────────────────

/**
 * Inverse sRGB EOTF — §4.1.
 *
 * The stage most often skipped, and skipping it is a real error: sRGB values are
 * gamma-encoded and not proportional to light intensity. Treating them as linear
 * compresses differences in the dark end, which is exactly where a design system's
 * greys live — so the rule would be least accurate on the most-duplicated colours.
 */
function toLinear(channel8Bit: number): number {
  const c = channel8Bit / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** D65, fixed and not configurable — §4.3. sRGB is natively D65, so no adaptation. */
const WHITE_X = 0.95047;
const WHITE_Y = 1.0;
const WHITE_Z = 1.08883;

const DELTA = 6 / 29;
const DELTA_CUBED = DELTA * DELTA * DELTA;

function pivot(t: number): number {
  return t > DELTA_CUBED ? Math.cbrt(t) : t / (3 * DELTA * DELTA) + 4 / 29;
}

/** 8-bit sRGB → CIE L\*a\*b\* — §4.2 and §4.3, D65 throughout. */
export function toLab(colour: Pick<QuantisedColour, 'r' | 'g' | 'b'>): Lab {
  const r = toLinear(colour.r);
  const g = toLinear(colour.g);
  const b = toLinear(colour.b);

  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / WHITE_X;
  const y = (0.2126729 * r + 0.7151522 * g + 0.072175 * b) / WHITE_Y;
  const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / WHITE_Z;

  const fx = pivot(x);
  const fy = pivot(y);
  const fz = pivot(z);

  // `+ 0` normalises negative zero. A neutral grey gives `fx === fy`, so `a*` comes
  // out as `-0`, which renders as "-0.000" in a UI and compares unequal to `0` under
  // `Object.is`. Harmless arithmetically and confusing everywhere else.
  return { l: 116 * fy - 16 + 0, a: 500 * (fx - fy) + 0, b: 200 * (fy - fz) + 0 };
}

// ── Distance · §5 ───────────────────────────────────────────────────────────

const DEG = 180 / Math.PI;
const RAD = Math.PI / 180;

/** `atan2` in degrees, normalised to 0–360. Negative hue angles break the `R_T` term. */
function hueDegrees(b: number, a: number): number {
  if (a === 0 && b === 0) return 0;
  const angle = Math.atan2(b, a) * DEG;
  return angle >= 0 ? angle : angle + 360;
}

/**
 * CIEDE2000 — the full formulation with `S_L`, `S_C`, `S_H` and the `R_T` rotation.
 *
 * **`R_T` is the reason this is not CIE76.** §5.2 measured CIE76 overstating
 * difference by up to 7× in the saturated blue region around hue 275°, which produces
 * *false negatives*: `#0000FF` and `#0000F0` measure 6.38 under CIE76 and are not
 * reported, while ΔE₀₀ measures 1.911 and correctly flags two blues nobody can tell
 * apart. A design system's accent colour is very often a saturated blue, so the
 * cheaper metric would be least reliable on the single most duplicated colour in the
 * file.
 *
 * Parametric weights `k_L = k_C = k_H = 1`. They exist for textile viewing conditions
 * and have no defensible value for a screen.
 */
export function deltaE2000(one: Lab, two: Lab): number {
  const lBar = (one.l + two.l) / 2;
  const c1 = Math.hypot(one.a, one.b);
  const c2 = Math.hypot(two.a, two.b);
  const cBar = (c1 + c2) / 2;

  // The a* adjustment that pulls near-neutral colours off the a*=0 axis, so hue is
  // meaningful for greys rather than arbitrary.
  const cBar7 = Math.pow(cBar, 7);
  const g = 0.5 * (1 - Math.sqrt(cBar7 / (cBar7 + 6103515625))); // 25^7
  const a1 = (1 + g) * one.a;
  const a2 = (1 + g) * two.a;

  const c1Prime = Math.hypot(a1, one.b);
  const c2Prime = Math.hypot(a2, two.b);
  const cBarPrime = (c1Prime + c2Prime) / 2;

  const h1 = hueDegrees(one.b, a1);
  const h2 = hueDegrees(two.b, a2);

  const deltaL = two.l - one.l;
  const deltaC = c2Prime - c1Prime;

  // Hue difference takes the short way round the circle. A naive subtraction makes
  // 359° and 1° look 358° apart when they are 2°.
  let deltaH: number;
  if (c1Prime * c2Prime === 0) {
    deltaH = 0;
  } else if (Math.abs(h2 - h1) <= 180) {
    deltaH = h2 - h1;
  } else {
    deltaH = h2 > h1 ? h2 - h1 - 360 : h2 - h1 + 360;
  }

  const deltaHPrime = 2 * Math.sqrt(c1Prime * c2Prime) * Math.sin((deltaH / 2) * RAD);

  let hBar: number;
  if (c1Prime * c2Prime === 0) {
    hBar = h1 + h2;
  } else if (Math.abs(h1 - h2) <= 180) {
    hBar = (h1 + h2) / 2;
  } else {
    hBar = h1 + h2 < 360 ? (h1 + h2 + 360) / 2 : (h1 + h2 - 360) / 2;
  }

  const t =
    1 -
    0.17 * Math.cos((hBar - 30) * RAD) +
    0.24 * Math.cos(2 * hBar * RAD) +
    0.32 * Math.cos((3 * hBar + 6) * RAD) -
    0.2 * Math.cos((4 * hBar - 63) * RAD);

  const lBarMinus50Sq = (lBar - 50) * (lBar - 50);
  const sL = 1 + (0.015 * lBarMinus50Sq) / Math.sqrt(20 + lBarMinus50Sq);
  const sC = 1 + 0.045 * cBarPrime;
  const sH = 1 + 0.015 * cBarPrime * t;

  const deltaTheta = 30 * Math.exp(-Math.pow((hBar - 275) / 25, 2));
  const cBarPrime7 = Math.pow(cBarPrime, 7);
  const rC = 2 * Math.sqrt(cBarPrime7 / (cBarPrime7 + 6103515625));
  const rT = -rC * Math.sin(2 * deltaTheta * RAD);

  const termL = deltaL / sL;
  const termC = deltaC / sC;
  const termH = deltaHPrime / sH;

  return Math.sqrt(termL * termL + termC * termC + termH * termH + rT * termC * termH);
}

// ── Derived thresholds · §6.3 ───────────────────────────────────────────────

/**
 * Every threshold derived from the one the user sets.
 *
 * Derived rather than separately configurable, per §6.3: only `T` is user-facing, so a
 * user adjusting one number cannot put the system into an inconsistent state — for
 * instance a grid edge too small for its own threshold, which would discard true
 * near-duplicates invisibly.
 */
export interface ColourThresholds {
  /** `similarityThreshold`. Two colours cluster at `ΔE₀₀ ≤ T`. */
  readonly t: number;
  /** `3 × T`. No cluster may exceed this diameter — §7.3. */
  readonly diameter: number;
  /** `max(2 × T, 5.0)`. `DSA-VAR-002`'s suggestion radius — §8.4. */
  readonly nearest: number;
  /** `8 × T`. `(a*, b*)` grid edge — §9.3. */
  readonly grid: number;
  /** `1.75 × T`. The sound L\* pruning bound — §9.2. */
  readonly lightness: number;
}

export function deriveThresholds(similarityThreshold: number): ColourThresholds {
  const t = similarityThreshold;
  return {
    t,
    diameter: 3 * t,
    nearest: Math.max(2 * t, 5),
    grid: 8 * t,
    lightness: 1.75 * t,
  };
}
