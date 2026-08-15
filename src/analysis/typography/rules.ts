/**
 * The seven typography rules — `RULES.md` §3, M5.1.
 *
 * **Precision over volume.** Every rule here declines to fire in more situations than
 * it fires in, and each refusal is a decision recorded next to it. A typography
 * auditor that flags a heading hierarchy as inconsistent is worse than one that misses
 * a defect, because the first teaches a user to ignore the whole category.
 *
 * The recurring guards:
 *
 * - **mixed is unknown, never a violation** — a paragraph with bold words is intended
 * - **units are never dropped** — `24px` and `150%` are not comparable numbers
 * - **remote is not invalid** — consuming a published library is the goal, not a defect
 * - **empty text is not audited** — a placeholder layer has made no decision yet
 */

import {
  type FileSnapshot,
  type Issue,
  type NodeSnapshot,
  type ProjectSettings,
  type StyleSnapshot,
} from '../../types/index';
import { buildIssue, nodeFingerprint, plural, valueFingerprint } from '../rules/context';
import type { AnalyserContext } from '../rules/context';
import { describeMeasure, isAuditableText, nodeSignature, styleSignature } from './signature';
import { deriveTypeScale, isOnScale, nearestOnScale, type TypeScale } from './scale';

export interface TypographyInput {
  readonly context: AnalyserContext;
  readonly snapshot: FileSnapshot;
  readonly project: ProjectSettings;
  /** Text nodes that passed eligibility and carry auditable content. */
  readonly nodes: readonly { readonly index: number; readonly node: NodeSnapshot }[];
  readonly scale: TypeScale;
  readonly textStyles: readonly StyleSnapshot[];
}

/** `DSA-TYP-001` — a text node with no text style. */
export function ruleNoTextStyle(input: TypographyInput): readonly Issue[] {
  const unstyled = input.nodes.filter(({ node }) => node.styles.text === null);
  if (unstyled.length === 0) return [];

  return unstyled.map(({ index, node }) =>
    buildIssue(input.context, {
      ruleId: 'DSA-TYP-001',
      fingerprint: nodeFingerprint('DSA-TYP-001', node.id),
      title: 'Text has no text style',
      detail:
        `${node.name} uses direct typography rather than a text style. ` +
        'Apply a text style. If none fits, this may indicate a gap in the type system.',
      nodeIndices: [index],
      occurrenceCount: 1,
    }),
  );
}

/**
 * `DSA-TYP-002` — two local text styles with identical definitions.
 *
 * **Name is ignored**, per the rule: "the point is that different names hide identical
 * definitions". Bucketed by signature, so this is linear rather than the pairwise
 * comparison the phrasing invites.
 */
export function ruleDuplicateTextStyles(input: TypographyInput): readonly Issue[] {
  const bySignature = new Map<string, StyleSnapshot[]>();

  for (const style of input.textStyles) {
    if (style.text === undefined) continue;
    const key = styleSignature(style.text);
    const existing = bySignature.get(key);
    if (existing === undefined) bySignature.set(key, [style]);
    else existing.push(style);
  }

  const issues: Issue[] = [];

  // Sorted, so the report is stable between two scans of an unchanged file. `Map`
  // iteration follows insertion, which follows whatever order Figma returned styles in.
  for (const [key, styles] of [...bySignature.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (styles.length < 2) continue;

    const names = styles
      .map((style) => style.name)
      .sort()
      .join(', ');

    issues.push(
      buildIssue(input.context, {
        ruleId: 'DSA-TYP-002',
        fingerprint: valueFingerprint('DSA-TYP-002', key),
        title: `${String(styles.length)} text styles are identical`,
        detail: `${names} share the same definition. Consolidate and remap usages.`,
        nodeIndices: [],
        occurrenceCount: styles.length,
      }),
    );
  }

  return issues;
}

/** `DSA-TYP-003` — a font size that sits outside the type scale. */
export function ruleFontSizeOffScale(input: TypographyInput): readonly Issue[] {
  // No scale, no question. Reporting "off scale" against a scale we invented would be
  // the rule asserting something the file never claimed.
  if (!input.scale.usable) return [];

  const offScale = new Map<number, number[]>();

  for (const { index, node } of input.nodes) {
    const text = node.text;
    // Mixed formatting has no single size. Unknown is not a violation.
    if (text === null || text.hasMixedStyling || text.fontSize === null) continue;
    if (isOnScale(text.fontSize, input.scale)) continue;

    const existing = offScale.get(text.fontSize);
    if (existing === undefined) offScale.set(text.fontSize, [index]);
    else existing.push(index);
  }

  return [...offScale.entries()]
    .sort(([a], [b]) => a - b)
    .map(([size, indices]) => {
      const nearest = nearestOnScale(size, input.scale);

      return buildIssue(input.context, {
        ruleId: 'DSA-TYP-003',
        fingerprint: valueFingerprint('DSA-TYP-003', String(size)),
        title: `${String(size)}px sits outside the type scale`,
        detail:
          `${String(size)}px is used on ${String(indices.length)} ${plural(indices.length, 'layer')} ` +
          `but is not part of the ${input.scale.source === 'styles' ? 'declared' : 'observed'} scale. ` +
          (nearest.length > 0 ? `Nearest scale values: ${nearest.map(String).join(', ')}.` : ''),
        nodeIndices: indices,
        occurrenceCount: indices.length,
      });
    });
}

/**
 * Groups unstyled text by a key, for the two consistency rules.
 *
 * **Styled text is excluded**, per DSA-TYP-004: "and no distinguishing text style is
 * applied". A caption style and a body style at the same size are *supposed* to differ,
 * and a rule that ignored that would fire on every well-built system in existence.
 */
function groupUnstyled(
  input: TypographyInput,
  keyOf: (node: NodeSnapshot) => string | null,
  valueOf: (node: NodeSnapshot) => string | null,
): ReadonlyMap<string, Map<string, number[]>> {
  const groups = new Map<string, Map<string, number[]>>();

  for (const { index, node } of input.nodes) {
    if (node.styles.text !== null) continue;

    const key = keyOf(node);
    const value = valueOf(node);
    if (key === null || value === null) continue;

    const byValue = groups.get(key) ?? new Map<string, number[]>();
    const indices = byValue.get(value) ?? [];
    indices.push(index);
    byValue.set(value, indices);
    groups.set(key, byValue);
  }

  return groups;
}

/** `DSA-TYP-004` — one font size carrying several line heights. */
export function ruleInconsistentLineHeight(input: TypographyInput): readonly Issue[] {
  const groups = groupUnstyled(
    input,
    (node) => {
      const text = node.text;
      if (text === null || text.hasMixedStyling || text.fontSize === null) return null;
      return String(text.fontSize);
    },
    (node) => {
      const line = node.text?.lineHeight;
      // Mixed line height within one node is not a *group* inconsistency; it is one
      // node's internal formatting, which this rule does not judge.
      return line === undefined || line === null ? null : describeMeasure(line);
    },
  );

  return consistencyIssues(input, groups, {
    ruleId: 'DSA-TYP-004',
    label: 'line height',
    title: (size, count) => `${size}px text uses ${String(count)} different line heights`,
  });
}

/** `DSA-TYP-005` — one size and weight carrying several letter spacings. */
export function ruleInconsistentLetterSpacing(input: TypographyInput): readonly Issue[] {
  const groups = groupUnstyled(
    input,
    (node) => {
      const text = node.text;
      if (text === null || text.hasMixedStyling || text.fontSize === null) return null;
      if (text.fontStyle === null) return null;
      // Grouped by size *and weight*, per the rule. Tracking at a display weight is a
      // different decision from tracking at body weight.
      return `${String(text.fontSize)}|${text.fontStyle}`;
    },
    (node) => {
      const spacing = node.text?.letterSpacing;
      return spacing === undefined || spacing === null ? null : describeMeasure(spacing);
    },
  );

  return consistencyIssues(input, groups, {
    ruleId: 'DSA-TYP-005',
    label: 'letter spacing',
    title: (key, count) =>
      `${key.split('|')[0] ?? key}px text uses ${String(count)} different letter spacings`,
  });
}

function consistencyIssues(
  input: TypographyInput,
  groups: ReadonlyMap<string, Map<string, number[]>>,
  rule: {
    readonly ruleId: 'DSA-TYP-004' | 'DSA-TYP-005';
    readonly label: string;
    readonly title: (key: string, distinct: number) => string;
  },
): readonly Issue[] {
  const issues: Issue[] = [];

  for (const [key, byValue] of [...groups.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    // One value is consistency, which is the point. Two or more is the finding.
    if (byValue.size < 2) continue;

    const values = [...byValue.entries()].sort(([a], [b]) => (a < b ? -1 : 1));
    const indices = values.flatMap(([, list]) => list).sort((a, b) => a - b);

    issues.push(
      buildIssue(input.context, {
        ruleId: rule.ruleId,
        fingerprint: valueFingerprint(rule.ruleId, key),
        title: rule.title(key, byValue.size),
        detail:
          `${values.map(([value, list]) => `${value} on ${String(list.length)}`).join(', ')}. ` +
          `Standardise the ${rule.label}, or apply text styles that make the difference deliberate.`,
        nodeIndices: indices,
        occurrenceCount: indices.length,
      }),
    );
  }

  return issues;
}

/**
 * `DSA-TYP-006` — unstyled text that exactly matches an existing style.
 *
 * The flagship of the category: zero ambiguity, and the one typography rule `RULES.md`
 * marks auto-fixable. **Exactly** means exactly — same family, weight, size, line
 * height *and unit*, letter spacing *and unit*, case and decoration.
 */
export function ruleRawTextMatchesStyle(input: TypographyInput): readonly Issue[] {
  const bySignature = new Map<string, StyleSnapshot>();

  for (const style of input.textStyles) {
    if (style.text === undefined) continue;
    const key = styleSignature(style.text);
    // First wins, and the styles arrive sorted, so the named style is stable when a
    // file has duplicates. `DSA-TYP-002` reports the duplication separately.
    if (!bySignature.has(key)) bySignature.set(key, style);
  }

  if (bySignature.size === 0) return [];

  const matches = new Map<string, number[]>();

  for (const { index, node } of input.nodes) {
    if (node.styles.text !== null) continue;
    if (node.text === null) continue;

    // `null` for mixed formatting or an unreadable font — a node that cannot be
    // reduced to one definition cannot exactly match one.
    const key = nodeSignature(node.text);
    if (key === null || !bySignature.has(key)) continue;

    const existing = matches.get(key);
    if (existing === undefined) matches.set(key, [index]);
    else existing.push(index);
  }

  return [...matches.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, indices]) => {
      const style = bySignature.get(key);

      return buildIssue(input.context, {
        ruleId: 'DSA-TYP-006',
        fingerprint: valueFingerprint('DSA-TYP-006', key),
        title: `Raw text matches ${style?.name ?? 'an existing style'}`,
        detail:
          `${String(indices.length)} ${plural(indices.length, 'layer')} use typography identical to ` +
          `${style?.name ?? 'an existing text style'} without applying it. Apply ${style?.name ?? 'the style'}.`,
        nodeIndices: indices,
        occurrenceCount: indices.length,
      });
    });
}

/**
 * `DSA-TYP-007` — more distinct font families than the threshold.
 *
 * **Advisory, non-scoring.** `RULES.md`: "some brands legitimately run three or four
 * families and the tool has no business ruling on that."
 */
export function ruleExcessiveFontFamilies(input: TypographyInput): readonly Issue[] {
  const families = new Set<string>();
  const byFamily = new Map<string, number[]>();

  for (const { index, node } of input.nodes) {
    const family = node.text?.fontFamily;
    // Mixed fonts within a node contribute no single family to count.
    if (family === undefined || family === null) continue;
    families.add(family);

    const existing = byFamily.get(family);
    if (existing === undefined) byFamily.set(family, [index]);
    else existing.push(index);
  }

  const limit = input.project.detection.thresholds.maxFontFamilies;
  if (families.size <= limit) return [];

  const named = [...families].sort().join(', ');
  // One representative node per family, so the finding is navigable without carrying
  // every text node in the file.
  const representatives = [...byFamily.values()]
    .map((indices) => indices[0])
    .filter((index): index is number => index !== undefined)
    .sort((a, b) => a - b);

  return [
    buildIssue(input.context, {
      ruleId: 'DSA-TYP-007',
      fingerprint: valueFingerprint('DSA-TYP-007', named),
      title: `${String(families.size)} font families in use`,
      detail: `${named}. More than ${String(limit)} families often means content arrived from outside the system.`,
      nodeIndices: representatives,
      occurrenceCount: families.size,
    }),
  ];
}

export const TYPOGRAPHY_RULES: readonly ((input: TypographyInput) => readonly Issue[])[] = [
  ruleNoTextStyle,
  ruleDuplicateTextStyles,
  ruleFontSizeOffScale,
  ruleInconsistentLineHeight,
  ruleInconsistentLetterSpacing,
  ruleRawTextMatchesStyle,
  ruleExcessiveFontFamilies,
];

export { deriveTypeScale, isAuditableText };
