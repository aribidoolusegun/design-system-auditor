/**
 * Canonical typography keys — M5.1.
 *
 * Every typography comparison in this category goes through here, for one reason:
 * **`24px` and `150%` are different line heights**, and a key that dropped the unit
 * would call them equal roughly at random. Two styles that "look identical" to
 * `DSA-TYP-002` must be identical in units as well as numbers.
 *
 * **Not `JSON.stringify`.** Property order there follows insertion, so two equal
 * objects built by different code paths can serialise differently — and any field
 * added to the shape later silently joins the equality test. These keys name their
 * fields explicitly, in a fixed order, and include nothing a rule does not compare.
 *
 * **Mixed is not a value.** `TextSnapshot` reports `null` where Figma reported
 * `figma.mixed`, and every function here returns `null` rather than inventing a key
 * for it. A node whose font size varies across its characters has no font size, and
 * asking whether it is on the type scale is not a question with an answer.
 */

import type { TextSnapshot, TextStyleSnapshot } from '../../types/index';

/**
 * Rounded to three decimals before keying.
 *
 * Real files carry `15.999999` and `16.000001` from resize arithmetic. Three decimals
 * is the same precision `utils/colour` already uses for the same reason: past it, two
 * values that differ are the same value to any renderer and to any designer.
 *
 * This is a *keying* rule, not a tolerance. Nothing here permits a value to be treated
 * as another value — it only stops floating-point noise splitting one value into two.
 */
function n(value: number): string {
  return value.toFixed(3);
}

/**
 * `20/PIXELS`, `150/PERCENT`, `AUTO`. The unit is never optional.
 *
 * **`AUTO` is keyed on the unit alone, whatever value rides with it.** The collector
 * gives a *node* `{ value: 0, unit: 'AUTO' }` and a *style* `{ value: null, unit:
 * 'AUTO' }`, so keying on the pair would make `0.000/AUTO` and `AUTO` different keys —
 * and `DSA-TYP-006` would never match an auto-leaded node to an auto-leaded style. A
 * silent false negative on exactly the text most likely to be correct.
 *
 * Normalising here rather than in the collector keeps one definition of equality in one
 * file, which is the reason this module exists.
 */
function unitKey(measure: { readonly value: number | null; readonly unit: string } | null): string {
  if (measure === null) return 'MIXED';
  if (measure.unit === 'AUTO' || measure.value === null) return measure.unit;
  return `${n(measure.value)}/${measure.unit}`;
}

/**
 * The full typographic definition of a **text style**.
 *
 * The field list is `RULES.md` DSA-TYP-002's, verbatim: "family, weight, size, line
 * height, letter spacing, case, decoration". Paragraph spacing and indent are
 * collected but deliberately **not** in the key — the rule does not name them, and
 * widening an equality test beyond its specification is how a duplicate-detector stops
 * finding duplicates.
 */
export function styleSignature(style: TextStyleSnapshot): string {
  return [
    style.fontFamily,
    style.fontStyle,
    n(style.fontSize),
    unitKey(style.lineHeight),
    unitKey({ value: style.letterSpacing.value, unit: style.letterSpacing.unit }),
    style.textCase,
    style.textDecoration,
  ].join('|');
}

/**
 * The same signature for a **text node**, or `null` when it cannot be computed.
 *
 * `null` for mixed formatting or an unreadable font — and that is the whole guard for
 * `DSA-TYP-006`. A node whose properties vary across its characters cannot "exactly
 * match" a single style, and a rule that coerced its way to a key would report a match
 * that is not there.
 */
export function nodeSignature(text: TextSnapshot): string | null {
  if (text.hasMixedStyling) return null;
  if (text.fontFamily === null || text.fontStyle === null || text.fontSize === null) return null;
  if (text.lineHeight === null || text.letterSpacing === null) return null;

  return [
    text.fontFamily,
    text.fontStyle,
    n(text.fontSize),
    unitKey(text.lineHeight),
    unitKey(text.letterSpacing),
    text.textCase ?? 'ORIGINAL',
    text.textDecoration ?? 'NONE',
  ].join('|');
}

/** A readable rendering of a line height or letter spacing, for issue evidence. */
export function describeMeasure(
  measure: { readonly value: number | null; readonly unit: string } | null,
): string {
  if (measure === null) return 'mixed';
  if (measure.value === null || measure.unit === 'AUTO') return 'auto';
  if (measure.unit === 'PERCENT') return `${String(measure.value)}%`;
  return `${String(measure.value)}px`;
}

/**
 * Whether a text node carries enough information to be judged at all.
 *
 * The gate every node-level typography rule passes through. Deliberately narrow: it
 * asks only whether the node *is* auditable text, not whether it is compliant.
 *
 * **Empty and whitespace-only text is excluded.** A layer with no characters still
 * carries typography configuration, but reporting "apply a text style" on an empty
 * placeholder is noise about a decision nobody has made yet — and real files are full
 * of them. `TextSnapshot.length` is a character *count*; the collector never stores the
 * copy itself, which is also what keeps product text out of the audit entirely.
 */
export function isAuditableText(text: TextSnapshot | null): text is TextSnapshot {
  return text !== null && text.length > 0;
}
