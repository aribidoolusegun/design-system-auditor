/**
 * `settingsHash` — `DATA_MODEL.md` §6, `HEALTH_SCORE.md` §3.2 and §8.2.
 *
 * **Two reports are only comparable if this matches.** A scan at ΔE 2.0 against one at
 * ΔE 8.0 is not a trend, it is noise, and the UI has to be able to detect that and say
 * so rather than drawing a line between the two points.
 *
 * **It covers only what changes the score.** That boundary is the design: theme,
 * `groupBy`, window size and every other presentational setting are excluded, because
 * a user who switches to dark mode has not made their previous scan incomparable. The
 * moment this hash covers a setting that cannot move the number, every harmless
 * preference change severs a team's history.
 */

import type { ProjectSettings, RuleOverride, UserSettings } from '../../types/index';

/**
 * FNV-1a, 32-bit, rendered as eight hex characters.
 *
 * Not cryptographic and does not need to be. The question is *"are these two runs
 * comparable"*, the inputs are our own settings objects rather than anything an
 * attacker supplies, and a collision costs a spurious trend line. `SubtleCrypto` is
 * unavailable in the Figma sandbox anyway, and pulling in a hash library for this
 * would be a dependency for eight characters.
 */
function fnv1a(input: string): string {
  let hash = 0x811c9dc5;

  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    // `Math.imul` keeps the multiply in 32-bit space. A plain `*` overflows into
    // float territory and silently stops being FNV.
    hash = Math.imul(hash, 0x01000193);
  }

  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * The score-affecting settings, in a fixed order.
 *
 * Built by hand rather than by `JSON.stringify(settings)`, and that is deliberate on
 * two counts. Stringifying the whole object would fold in presentational settings, so
 * changing the theme would break comparability. It would also make key order — which
 * `JSON.stringify` takes from insertion — part of the hash, so two settings objects
 * that are equal could hash differently depending on how they were constructed.
 */
/** Every rule threshold, in declaration order. */
function thresholds(project: ProjectSettings): string {
  const t = project.detection.thresholds;
  return [
    t.duplicateColourMinNodes,
    t.hardcodedColourMinNodes,
    t.maxFontFamilies,
    t.maxSpacingValues,
    t.overrideSprawlCount,
    t.componentSimilarity,
    t.autoLayoutAlignTolerance,
  ]
    .map(String)
    .join('|');
}

/** Everything that can change which nodes are eligible, and so every denominator. */
function exclusions(project: ProjectSettings): string {
  const e = project.exclusions;
  const h = e.heuristics;

  return [
    String(e.ignoreHiddenLayers),
    String(e.scanHiddenInsideComponents),
    String(e.ignoreLockedLayers),
    e.ignoredPageIds.join('+'),
    e.ignoredPagePatterns.join('+'),
    String(e.ignoreExternalInstanceInternals),
    String(e.ignoreRemoteStyles),
    String(e.treatFileAsLibrary),
    e.ignoredNamePatterns.join('+'),
    String(e.excludeFullyTransparent),
    String(e.excludeClippedOut),
    String(e.excludeCoverFrame),
    String(e.excludeLooseCanvasContent),
    String(h.enabled),
    String(h.iconMaxSize),
    h.iconNamePatterns.join('+'),
    h.illustrationNamePatterns.join('+'),
    h.logoNamePatterns.join('+'),
    h.forceIncludePatterns.join('+'),
  ].join('|');
}

function scoreAffecting(project: ProjectSettings, performance: UserSettings['performance']) {
  const rules = Object.entries(project.rules)
    .filter((entry): entry is [string, RuleOverride] => entry[1] !== undefined)
    .map(
      ([ruleId, override]) => `${ruleId}:${String(override.enabled)}:${override.severity ?? '-'}`,
    )
    // Sorted, because a rule override map is built by user interaction and its key
    // order is arbitrary. Without this the same overrides hash differently after a
    // reload.
    .sort();

  return [
    `v1`,
    `colour.similarityThreshold=${String(project.detection.colour.similarityThreshold)}`,
    `colour.ignoreAlphaBelow=${String(project.detection.colour.ignoreAlphaBelow)}`,
    `spacing.mode=${project.detection.spacing.mode}`,
    `spacing.base=${String(project.detection.spacing.base)}`,
    `spacing.scale=${project.detection.spacing.scale.join('|')}`,
    `spacing.tolerance=${String(project.detection.spacing.tolerance)}`,
    `radius.scale=${project.detection.radius.scale.join('|')}`,
    `typography.scaleSource=${project.detection.typography.scaleSource}`,
    // Rule thresholds gate whether a finding exists at all — `duplicateColourMinNodes`
    // at 3 and at 30 produce different issue lists from one snapshot.
    `thresholds=${thresholds(project)}`,
    // **Exclusions move the denominator.** Turning off `excludeClippedOut` returns
    // nodes to `eligibleNodes`, which changes every category density and therefore the
    // score, without a single finding changing. Easy to leave out on the reasoning
    // that exclusions are "not detection" — and that omission would silently present
    // two incomparable runs as a trend.
    `exclusions=${exclusions(project)}`,
    // §8.2 — the toggle moves findings into and out of the list together with the
    // numerator, so runs either side of it are not comparable.
    `showHeuristicFindings=${String(project.showHeuristicFindings)}`,
    // A collection parameter: it changes the snapshot, not the interpretation of one.
    // `ARCHITECTURE.md` §4 folds it in here for exactly that reason.
    `deepScanInstances=${String(performance.deepScanInstances)}`,
    `rules=${rules.join(',')}`,
  ].join(';');
}

export function settingsHash(
  project: ProjectSettings,
  performance: UserSettings['performance'],
): string {
  return fnv1a(scoreAffecting(project, performance));
}
