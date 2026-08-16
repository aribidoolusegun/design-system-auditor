/**
 * The spacing and radius scales — `SETTINGS.md` §3.2–3.3, M6.
 *
 * **Configured, never inferred.** This is the sharpest difference from typography.
 * `DSA-TYP-003` derives a type scale from the file because nothing declares one;
 * `RULES.md` §5 opens by saying spacing is measured against "`settings.spacing`, which
 * supports linear bases and explicit non-linear ramps". The team states the scale, and
 * the analyser's job is to apply it — not to guess what the file seems to be doing and
 * then grade the file against its own habits.
 *
 * That also means there is deliberately **no outlier rule here**. Frequency is not
 * correctness: a 40px gap used once may be exactly right on a hero, and a 13px gap used
 * two hundred times is two hundred mistakes. `DSA-SPC-004` reports sprawl as a
 * file-level observation precisely so this module never has to make that judgement.
 */

import type { ProjectSettings } from '../../types/index';

export interface Scale {
  /**
   * `false` when no scale could be established, and every rule that measures against
   * it then reports nothing.
   *
   * Reachable two ways: `custom` mode with an empty list, and a non-positive `linear`
   * base. Both mean the user has not told us what "on scale" means, and a rule that
   * answered anyway would flag every value in the file against a scale nobody set.
   */
  readonly usable: boolean;
  readonly describe: string;
  /** Whether a value sits on the scale, within tolerance. */
  readonly test: (value: number) => boolean;
  /** The one or two scale values a user would reach for instead. Evidence, not a fix. */
  readonly nearest: (value: number) => readonly number[];
}

const UNUSABLE: Scale = {
  usable: false,
  describe: 'no scale configured',
  test: () => true,
  nearest: () => [],
};

/** Three decimals, as everywhere else — floating-point noise, never a tolerance. */
const round = (value: number): number => Math.round(value * 1000) / 1000;

/**
 * Zero is never off-scale — for gaps, padding or radius.
 *
 * A gap of `0` is not a spacing value chosen badly; it is the absence of a gap, and the
 * same is true of `0` padding and a square corner. `RULES.md` reads literally as "any
 * of the four padding values not present in the configured scale", and under the
 * *default* settings that already passes — `0 % 8 === 0`, and the default radius scale
 * lists `0` explicitly, which shows the authors thought about zero and admitted it.
 *
 * Applying it in `custom` mode too keeps the two modes consistent. Without this, a team
 * switching to the recommended `custom [4,8,12,…]` ramp would suddenly see a finding on
 * essentially every frame in their file, and would rightly stop trusting the category.
 */
const isZero = (value: number): boolean => Math.abs(value) < 0.0005;

function fromList(values: readonly number[], tolerance: number, label: string): Scale {
  const sorted = [...new Set(values.map(round))].sort((a, b) => a - b);
  if (sorted.length === 0) return UNUSABLE;

  return {
    usable: true,
    describe: label,
    test: (value) =>
      isZero(value) || sorted.some((candidate) => Math.abs(candidate - value) <= tolerance),
    nearest: (value) =>
      [...sorted]
        .sort((a, b) => Math.abs(a - value) - Math.abs(b - value) || a - b)
        .slice(0, 2)
        .sort((a, b) => a - b),
  };
}

function linear(base: number, tolerance: number): Scale {
  // A base of `0` would make every value a multiple, and a negative base is
  // meaningless. Neither is a scale, so neither gets to grade the file.
  if (!Number.isFinite(base) || base <= 0) return UNUSABLE;

  const stepOf = (value: number): number => Math.round(value / base) * base;

  return {
    usable: true,
    describe: `multiples of ${String(base)}`,
    // Negative gaps are representable in Figma and land on the scale symmetrically —
    // `-8` is as much a multiple of 8 as `8`. The rule asks about the value, not its
    // sign, and overlap is `DSA-LAY-*`'s question rather than this one's.
    test: (value) => isZero(value) || Math.abs(stepOf(value) - value) <= tolerance,
    nearest: (value) => {
      const step = stepOf(value);
      const other = step < value ? step + base : step - base;
      return [step, other].sort((a, b) => a - b).map(round);
    },
  };
}

/**
 * The spacing scale for gaps and padding — `detection.spacing`.
 *
 * `linear` accepts every multiple of `base`; `custom` accepts only the listed values.
 * `SETTINGS.md` is blunt that these are not interchangeable: `linear: 4` wrongly
 * accepts 36, 44 and 52 on a system whose ramp is `4, 8, 12, 16, 24, 32, 48, 64`.
 */
export function spacingScale(project: ProjectSettings): Scale {
  const { mode, base, scale, tolerance } = project.detection.spacing;
  const safeTolerance = Number.isFinite(tolerance) && tolerance > 0 ? tolerance : 0;

  return mode === 'custom'
    ? fromList(scale, safeTolerance, `the configured scale (${scale.join(', ')})`)
    : linear(base, safeTolerance);
}

/**
 * The radius scale — `detection.radius.scale`.
 *
 * Separate from spacing because, as `SETTINGS.md` §3.3 puts it, "radius ramps almost
 * never match spacing ramps — a system on 8pt spacing routinely uses a 2px radius".
 * Sharing one scale would manufacture findings.
 *
 * Tolerance is deliberately **not** applied: it is a spacing setting, and `SETTINGS.md`
 * scopes it to `DSA-SPC-001, -002, -004, -005`. `-003` is absent from that list.
 */
export function radiusScale(project: ProjectSettings): Scale {
  const values = project.detection.radius.scale;
  return fromList(values, 0, `the radius scale (${values.join(', ')})`);
}

/**
 * Whether a shape is fully rounded — excluded from `DSA-SPC-003`.
 *
 * `RULES.md`: "Fully rounded shapes (radius ≥ half the shorter dimension) are excluded —
 * that's a pill, not an off-scale value." A pill's radius is a consequence of its
 * height, so it tracks the height rather than the scale and always will.
 */
export function isFullyRounded(radius: number, width: number, height: number): boolean {
  const shorter = Math.min(width, height);
  if (!Number.isFinite(shorter) || shorter <= 0) return false;
  return radius >= shorter / 2;
}
